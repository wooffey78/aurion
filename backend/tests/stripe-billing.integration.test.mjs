import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const databaseUrl = process.env.DATABASE_URL || process.env.AURION_INTEGRATION_DATABASE_URL;
// RLS 074 : le webhook Stripe s'exécute sur le pool d'administration inter-entreprises.
const adminDatabaseUrl = process.env.AURION_ADMIN_DATABASE_URL;
const enabled = process.env.AURION_INTEGRATION_TESTS === '1' && Boolean(databaseUrl) && Boolean(adminDatabaseUrl);

if (!enabled) {
  test('Stripe billing integration tests require the disposable PostgreSQL CI service', { skip: 'AURION_INTEGRATION_TESTS=1, DATABASE_URL et AURION_ADMIN_DATABASE_URL sont requis' }, () => {});
} else {
  // Exercise production configuration and the forwarded client-IP path, but only against disposable CI PostgreSQL.
  process.env.NODE_ENV = 'production';
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET ||= 'aurion-integration-tests-only-secret-at-least-32-characters';
  process.env.COOKIE_SECURE = 'true';
  process.env.AURION_ENCRYPTION_KEY ||= 'integration-only-encryption-key-please-32-chars';
  process.env.AURION_ENCRYPTION_KEY_VERSION ||= 'ci-k1';
  process.env.AURION_SUPPORT_EMAIL ||= 'support@example.invalid';
  process.env.AURION_STORAGE_BACKEND = 's3';
  process.env.AURION_S3_BUCKET ||= 'aurion-stripe-tests-only';
  process.env.AURION_S3_ACCESS_KEY ||= 'ci-only-access-key';
  process.env.AURION_S3_SECRET_KEY ||= 'ci-only-secret-key';
  process.env.APP_BASE_URL = 'https://aurion.integration.test';
  process.env.CORS_ORIGIN = 'https://aurion.integration.test';
  process.env.STRIPE_SECRET_KEY ||= 'sk_test_integration_not_real';
  process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_aurion_integration_test_secret';

  // RLS 074 : module db complet (query tenant-aware + withTenant) ; le Pool reste db.db.
  const [{ buildApp }, db, { ensureLegalDocuments, legalDocumentsReadyForContracts }] = await Promise.all([
    import('../dist/app.js'),
    import('../dist/db.js'),
    import('../dist/services/account.js'),
  ]);
  const app = await buildApp();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const createdOrganizations = new Set();
  const createdUsers = new Set();
  let registrationIpCounter = 1;

  // Fixture isolée : simule des documents déjà publiés uniquement dans la base PostgreSQL jetable de CI.
  // Les fichiers juridiques du dépôt restent des brouillons et aucune règle de production n'est contournée.
  const ciLegalFixtureVersion = 'ci-fixture-15.3.20';
  async function seedCiPublishedLegalDocuments() {
    const documents = [
      ['cgv', 'CGV de test — fixture CI'],
      ['privacy', 'Confidentialité de test — fixture CI'],
      ['legal-notice', 'Mentions légales de test — fixture CI'],
      ['cookies', 'Cookies de test — fixture CI'],
      ['dpa', 'DPA de test — fixture CI'],
    ];
    for (const [kind, title] of documents) {
      await db.query('update legal_documents set is_current=false where kind=$1 and is_current=true', [kind]);
      await db.query(`insert into legal_documents(kind,version,title,body,is_current,is_draft,published_at)
        values($1,$2,$3,'Fixture technique CI uniquement — document fictif non publiable.',true,false,now())
        on conflict(kind,version) do update set title=excluded.title,body=excluded.body,is_current=true,is_draft=false,published_at=now()`,
        [kind, ciLegalFixtureVersion, title]);
    }
    assert.equal(await legalDocumentsReadyForContracts(ciLegalFixtureVersion), true, 'la fixture CI doit satisfaire les cinq catégories contractuelles (DPA inclus, 15.4.54)');
  }

  async function registerAccount() {
    const registrationIp = `192.0.2.${registrationIpCounter++}`;
    const email = `stripe-integration-${crypto.randomUUID()}@example.test`;
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      headers: { 'x-forwarded-for': registrationIp },
      payload: { email, password: 'Integration-Test-Password-123!', acceptLegal: true },
    });
    assert.equal(response.statusCode, 201, response.body);
    const result = response.json();
    // Identité légale de la fixture : sans SIRET/SIREN, l'émission d'une facture est refusée
    // à juste titre par la porte des mentions obligatoires (aucune valeur inventée).
    await db.query("update organizations set siren='552100554',siret='55210055400013' where id=$1", [result.organization.id]);
    createdOrganizations.add(result.organization.id);
    if (result.user?.id) createdUsers.add(result.user.id);
    return { email, password: 'Integration-Test-Password-123!', userId: result.user?.id, token: result.accessToken, organizationId: result.organization.id };
  }

  async function createPendingPayment(account) {
    const id = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
    const reference = `AUR-TEST-${crypto.randomUUID()}`;
    const htCents = BigInt((await db.query("select price_ht_cents from plans where code='monthly'")).rows[0].price_ht_cents);
    const amount = Number((htCents * 12_000n + 5_000n) / 10_000n);
    // RLS 074 : insertion dans le contexte de l'organisation, comme la route authentifiée équivalente.
    await db.withTenant(account.organizationId, () => db.query(
      `insert into billing_payment_requests(organization_id,plan_code,method,reference,amount_ttc_cents,provider_session_id)
       values($1,'monthly','card',$2,$3,$4)`,
      [account.organizationId, reference, Math.round(amount), id],
    ));
    return {
      id,
      reference,
      amount: Math.round(amount),
      session: {
        id,
        object: 'checkout.session',
        mode: 'payment',
        payment_status: 'paid',
        amount_total: Math.round(amount),
        currency: 'eur',
        metadata: { organization_id: account.organizationId, plan_code: 'monthly', reference },
      },
    };
  }

  function signedHeader(rawBody, timestamp = Math.floor(Date.now() / 1000)) {
    const signature = crypto.createHmac('sha256', webhookSecret)
      .update(`${timestamp}.`, 'utf8')
      .update(rawBody)
      .digest('hex');
    return `t=${timestamp},v1=${signature}`;
  }

  async function postWebhook(event, signatureOverride) {
    const rawBody = Buffer.from(JSON.stringify(event));
    return app.inject({
      method: 'POST',
      url: '/billing/stripe/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': signatureOverride ?? signedHeader(rawBody),
      },
      payload: rawBody,
    });
  }

  async function paymentState(organizationId, sessionId) {
    // RLS 074 : lecture dans le contexte de l'organisation concernée.
    const result = await db.withTenant(organizationId, () => db.query(
      `select p.status payment_status,s.status subscription_status,s.current_period_end
         from billing_payment_requests p join subscriptions s on s.organization_id=p.organization_id
        where p.organization_id=$1 and p.provider_session_id=$2`,
      [organizationId, sessionId],
    ));
    assert.equal(result.rowCount, 1);
    return result.rows[0];
  }

  await app.ready();
  await ensureLegalDocuments();
  await seedCiPublishedLegalDocuments();

  test('retour Checkout: la session payée n’active l’abonnement qu’une fois', async () => {
    const account = await registerAccount();
    const payment = await createPendingPayment(account);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      assert.match(String(url), /^https:\/\/api\.stripe\.com\/v1\/checkout\/sessions\//);
      return new Response(JSON.stringify(payment.session), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    try {
      const first = await app.inject({
        method: 'GET',
        url: `/billing/checkout/complete?session_id=${encodeURIComponent(payment.id)}`,
        headers: { authorization: `Bearer ${account.token}` },
      });
      assert.equal(first.statusCode, 200, first.body);
      const once = await paymentState(account.organizationId, payment.id);
      assert.equal(once.payment_status, 'paid');
      assert.equal(once.subscription_status, 'active');

      const second = await app.inject({
        method: 'GET',
        url: `/billing/checkout/complete?session_id=${encodeURIComponent(payment.id)}`,
        headers: { authorization: `Bearer ${account.token}` },
      });
      assert.equal(second.statusCode, 200, second.body);
      const twice = await paymentState(account.organizationId, payment.id);
      assert.equal(new Date(twice.current_period_end).getTime(), new Date(once.current_period_end).getTime());
      assert.equal((await db.withTenant(account.organizationId, () => db.query("select count(*)::int n from subscription_events where organization_id=$1 and kind='payment_succeeded'", [account.organizationId]))).rows[0].n, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('retour navigateur et webhook simultanés ne prolongent la même période qu’une fois', async () => {
    const account = await registerAccount();
    const payment = await createPendingPayment(account);
    const event = {
      id: `evt_test_${crypto.randomUUID().replaceAll('-', '')}`,
      object: 'event', type: 'checkout.session.completed', data: { object: payment.session },
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify(payment.session), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
    try {
      const [browser, webhook] = await Promise.all([
        app.inject({ method: 'GET', url: `/billing/checkout/complete?session_id=${encodeURIComponent(payment.id)}`, headers: { authorization: `Bearer ${account.token}` } }),
        postWebhook(event),
      ]);
      assert.equal(browser.statusCode, 200, browser.body);
      assert.equal(webhook.statusCode, 200, webhook.body);
      const state = await paymentState(account.organizationId, payment.id);
      assert.equal(state.payment_status, 'paid');
      assert.equal(state.subscription_status, 'active');
      assert.equal((await db.withTenant(account.organizationId, () => db.query("select count(*)::int n from subscription_events where organization_id=$1 and kind='payment_succeeded'", [account.organizationId]))).rows[0].n, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('webhook Stripe signé: activation idempotente et rejet d’une signature invalide', async () => {
    const account = await registerAccount();
    const payment = await createPendingPayment(account);
    const event = {
      id: `evt_test_${crypto.randomUUID().replaceAll('-', '')}`,
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: payment.session },
    };
    const rawBody = Buffer.from(JSON.stringify(event));
    const invalid = await postWebhook(event, `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`);
    assert.equal(invalid.statusCode, 400);
    assert.equal((await paymentState(account.organizationId, payment.id)).payment_status, 'pending');

    const activated = await postWebhook(event);
    assert.equal(activated.statusCode, 200, activated.body);
    assert.equal(activated.json().activated, true);
    const afterActivation = await paymentState(account.organizationId, payment.id);
    assert.equal(afterActivation.payment_status, 'paid');

    const duplicateEvent = await postWebhook(event);
    assert.equal(duplicateEvent.statusCode, 200);
    assert.equal(duplicateEvent.json().duplicate, true);

    const distinctEventSameSession = await postWebhook({ ...event, id: `evt_test_${crypto.randomUUID().replaceAll('-', '')}` });
    assert.equal(distinctEventSameSession.statusCode, 200, distinctEventSameSession.body);
    assert.equal(distinctEventSameSession.json().activated, false);
    const afterReplay = await paymentState(account.organizationId, payment.id);
    assert.equal(new Date(afterReplay.current_period_end).getTime(), new Date(afterActivation.current_period_end).getTime());
    assert.equal((await db.withTenant(account.organizationId, () => db.query("select count(*)::int n from subscription_events where organization_id=$1 and kind='payment_succeeded'", [account.organizationId]))).rows[0].n, 1);
    assert.equal((await db.query("select count(*)::int n from billing_webhook_events where provider='stripe' and event_id=$1", [event.id])).rows[0].n, 1);
  });

  test('un montant ou une devise différente ne peut pas activer un abonnement', async () => {
    for (const invalidFields of [{ amount_total: 1 }, { currency: 'usd' }]) {
      const account = await registerAccount();
      const payment = await createPendingPayment(account);
      const event = {
        id: `evt_test_${crypto.randomUUID().replaceAll('-', '')}`,
        object: 'event',
        type: 'checkout.session.completed',
        data: { object: { ...payment.session, ...invalidFields } },
      };
      const response = await postWebhook(event);
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.json().status, 'invalid');
      assert.equal((await paymentState(account.organizationId, payment.id)).payment_status, 'pending');
      assert.equal((await paymentState(account.organizationId, payment.id)).subscription_status, 'trialing');
    }
  });

  test('une session inconnue signée est acquittée en 200 et journalisée sans activation', async () => {
    const account = await registerAccount();
    const event = {
      id: `evt_unmatched_${crypto.randomUUID().replaceAll('-', '')}`,
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: {
        id: `cs_unmatched_${crypto.randomUUID().replaceAll('-', '')}`,
        mode: 'payment', payment_status: 'paid', amount_total: 1200, currency: 'eur',
        metadata: { organization_id: account.organizationId, plan_code: 'monthly', reference: 'AUR-NOT-FOUND' },
      } },
    };
    const response = await postWebhook(event);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().status, 'unmatched');
    const saved = await db.query("select processed_at,payload from billing_webhook_events where provider='stripe' and event_id=$1", [event.id]);
    assert.equal(saved.rowCount, 1);
    assert.ok(saved.rows[0].processed_at);
    assert.equal((await db.withTenant(account.organizationId, () => db.query("select status from subscriptions where organization_id=$1",[account.organizationId]))).rows[0].status,'trialing');
  });

  test('une session payée d’une autre organisation ne peut pas être revendiquée au retour navigateur', async () => {
    const owner = await registerAccount();
    const attacker = await registerAccount();
    const payment = await createPendingPayment(owner);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify(payment.session), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
    try {
      const response = await app.inject({
        method: 'GET', url: `/billing/checkout/complete?session_id=${encodeURIComponent(payment.id)}`,
        headers: { authorization: `Bearer ${attacker.token}` },
      });
      assert.equal(response.statusCode, 400, response.body);
      assert.equal((await paymentState(owner.organizationId, payment.id)).payment_status, 'pending');
      assert.equal((await paymentState(owner.organizationId, payment.id)).subscription_status, 'trialing');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });


  test('Stripe checkout persists pending requests before contacting the provider and expires failures', async () => {
    const account = await registerAccount();
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (_url, options) => {
        assert.ok(options?.signal instanceof AbortSignal, 'a bounded request signal is required');
        const timeout = new Error('simulated provider timeout');
        timeout.name = 'TimeoutError';
        throw timeout;
      };
      const timedOut = await app.inject({
        method: 'POST', url: '/billing/subscribe',
        headers: { authorization: `Bearer ${account.token}` },
        payload: { planCode: 'monthly', method: 'card' },
      });
      assert.equal(timedOut.statusCode, 502, timedOut.body);

      globalThis.fetch = async (_url, options) => {
        assert.ok(options?.signal instanceof AbortSignal, 'a bounded request signal is required');
        return new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } });
      };
      const malformed = await app.inject({
        method: 'POST', url: '/billing/subscribe',
        headers: { authorization: `Bearer ${account.token}` },
        payload: { planCode: 'monthly', method: 'card' },
      });
      assert.equal(malformed.statusCode, 502, malformed.body);
      const saved = await db.withTenant(account.organizationId, () => db.query(
        "select count(*)::int n from billing_payment_requests where organization_id=$1 and method='card'",
        [account.organizationId],
      ));
      assert.equal(Number(saved.rows[0].n), 2);
      const statuses = await db.withTenant(account.organizationId, () => db.query("select status,count(*)::int n from billing_payment_requests where organization_id=$1 and method='card' group by status", [account.organizationId]));
      assert.deepEqual(Object.fromEntries(statuses.rows.map(row=>[row.status,Number(row.n)])), { pending: 1, canceled: 1 });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('Fastify inject: inscription/connexion, isolation inter-organisation et devis converti en facture', async () => {
    const owner = await registerAccount();
    const other = await registerAccount();
    const invalidActivity = await app.inject({
      method: 'POST', url: '/activities', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Activité invalide', vatRate: 'pas-un-taux' },
    });
    assert.equal(invalidActivity.statusCode, 400, invalidActivity.body);
    const login = await app.inject({
      method: 'POST', url: '/auth/login', payload: { email: owner.email, password: owner.password },
    });
    assert.equal(login.statusCode, 200, login.body);
    assert.equal(login.json().organizationId, owner.organizationId);

    const ownerActivities = await app.inject({
      method: 'GET', url: '/activities', headers: { authorization: `Bearer ${owner.token}` },
    });
    assert.equal(ownerActivities.statusCode, 200, ownerActivities.body);
    const ownerActivityId = ownerActivities.json()[0]?.id;
    assert.ok(ownerActivityId);
    const invalidActivityPatch = await app.inject({
      method: 'PATCH', url: `/activities/${ownerActivityId}`,
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { vatRate: 'pas-un-taux' },
    });
    assert.equal(invalidActivityPatch.statusCode, 400, invalidActivityPatch.body);

    const invalidSupplier = await app.inject({
      method: 'POST', url: '/suppliers', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 123, email: 'adresse-invalide' },
    });
    assert.equal(invalidSupplier.statusCode, 400, invalidSupplier.body);

    const supplierResponse = await app.inject({
      method: 'POST', url: '/suppliers', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Fournisseur d’intégration', logoUrl: 'https://tracker.example.test/pixel.png' },
    });
    assert.ok([200, 201].includes(supplierResponse.statusCode), supplierResponse.body);
    const supplierId = supplierResponse.json().id;
    const supplierLogo = await db.withTenant(owner.organizationId, () => db.query('select logo_url from suppliers where id=$1 and organization_id=$2',[supplierId,owner.organizationId]));
    assert.equal(supplierLogo.rows[0].logo_url, null, 'third-party logo URLs must never be persisted');

    const foreignSupplyCreate = await app.inject({
      method: 'POST', url: '/supplies', headers: { authorization: `Bearer ${other.token}` },
      payload: { name: 'Fourniture inter-organisation', supplierId, purchasePrice: 12 },
    });
    assert.equal(foreignSupplyCreate.statusCode, 400, foreignSupplyCreate.body);

    const ownerSupplyResponse = await app.inject({
      method: 'POST', url: '/supplies', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Fourniture propriétaire', supplierId, purchasePrice: 12 },
    });
    assert.equal(ownerSupplyResponse.statusCode, 201, ownerSupplyResponse.body);
    const ownerSupplyId = ownerSupplyResponse.json().id;

    const otherSupplyResponse = await app.inject({
      method: 'POST', url: '/supplies', headers: { authorization: `Bearer ${other.token}` },
      payload: { name: 'Fourniture locale', purchasePrice: 3 },
    });
    assert.equal(otherSupplyResponse.statusCode, 201, otherSupplyResponse.body);
    const foreignSupplyPatch = await app.inject({
      method: 'PATCH', url: `/supplies/${otherSupplyResponse.json().id}`,
      headers: { authorization: `Bearer ${other.token}` },
      payload: { supplierId, purchasePrice: 3 },
    });
    assert.equal(foreignSupplyPatch.statusCode, 400, foreignSupplyPatch.body);
    const otherSupplies = await app.inject({
      method: 'GET', url: '/supplies', headers: { authorization: `Bearer ${other.token}` },
    });
    assert.equal(otherSupplies.statusCode, 200, otherSupplies.body);
    assert.equal(otherSupplies.json().some(item => item.id === ownerSupplyId), false);

    const malformedClient = await app.inject({
      method: 'POST', url: '/clients', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 123 },
    });
    assert.equal(malformedClient.statusCode, 400, malformedClient.body);
    const malformedClientMinutes = await app.inject({
      method: 'POST', url: '/clients', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Client invalide', estimatedMinutes: 'pas-un-nombre' },
    });
    assert.equal(malformedClientMinutes.statusCode, 400, malformedClientMinutes.body);

    const clientResponse = await app.inject({
      method: 'POST', url: '/clients', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Client d’intégration', email: 'client@example.test', address: '1 rue de test' },
    });
    assert.equal(clientResponse.statusCode, 201, clientResponse.body);
    const clientId = clientResponse.json().id;

    const otherList = await app.inject({ method: 'GET', url: '/clients', headers: { authorization: `Bearer ${other.token}` } });
    assert.equal(otherList.statusCode, 200, otherList.body);
    assert.equal(otherList.json().some(client => client.id === clientId), false);
    const crossTenantPatch = await app.inject({
      method: 'PATCH', url: `/clients/${clientId}`, headers: { authorization: `Bearer ${other.token}` },
      payload: { name: 'Tentative inter-organisation' },
    });
    assert.equal(crossTenantPatch.statusCode, 404);

    const otherActivities = await app.inject({
      method: 'GET', url: '/activities', headers: { authorization: `Bearer ${other.token}` },
    });
    assert.equal(otherActivities.statusCode, 200, otherActivities.body);
    const foreignActivityId = otherActivities.json()[0]?.id;
    assert.ok(foreignActivityId);
    const crossTenantActivityUpdate = await app.inject({
      method: 'PATCH', url: `/activities/${foreignActivityId}`, headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Modification d’une activité étrangère' },
    });
    assert.equal(crossTenantActivityUpdate.statusCode, 404, crossTenantActivityUpdate.body);
    const crossTenantActivity = await app.inject({
      method: 'PATCH', url: `/clients/${clientId}`, headers: { authorization: `Bearer ${owner.token}` },
      payload: { activityId: foreignActivityId },
    });
    assert.equal(crossTenantActivity.statusCode, 400, crossTenantActivity.body);

    const invalidIntervention = await app.inject({
      method: 'POST', url: '/interventions', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Prestation invalide', durationMinutes: 'longtemps' },
    });
    assert.equal(invalidIntervention.statusCode, 400, invalidIntervention.body);
    const validIntervention = await app.inject({
      method: 'POST', url: '/interventions', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Prestation test', durationMinutes: '45', defaultPrice: '75.50' },
    });
    assert.equal(validIntervention.statusCode, 201, validIntervention.body);
    const foreignClientForDevice = await app.inject({
      method: 'POST', url: '/clients', headers: { authorization: `Bearer ${other.token}` },
      payload: { name: 'Client étranger appareil' },
    });
    assert.equal(foreignClientForDevice.statusCode, 201, foreignClientForDevice.body);
    const crossTenantDevice = await app.inject({
      method: 'POST', url: '/devices', headers: { authorization: `Bearer ${owner.token}` },
      payload: { clientId: foreignClientForDevice.json().id, type: 'smartphone' },
    });
    assert.equal(crossTenantDevice.statusCode, 400, crossTenantDevice.body);

    const invalidDevice = await app.inject({
      method: 'POST', url: '/devices', headers: { authorization: `Bearer ${owner.token}` },
      payload: { clientId: 'not-a-uuid', type: 'smartphone' },
    });
    assert.equal(invalidDevice.statusCode, 400, invalidDevice.body);
    const invalidWarranty = await app.inject({
      method: 'POST', url: '/warranty-policies', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Garantie invalide', durationMonths: 'beaucoup', scopeType: 'mauvais-scope' },
    });
    assert.equal(invalidWarranty.statusCode, 400, invalidWarranty.body);
    const validWarranty = await app.inject({
      method: 'POST', url: '/warranty-policies', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Garantie test', durationMonths: '24', scopeType: 'parts' },
    });
    assert.equal(validWarranty.statusCode, 201, validWarranty.body);
    const foreignWarrantyPatch = await app.inject({
      method: 'PATCH', url: `/warranty-policies/${validWarranty.json().id}`,
      headers: { authorization: `Bearer ${other.token}` },
      payload: { durationMonths: '36' },
    });
    assert.equal(foreignWarrantyPatch.statusCode, 404, foreignWarrantyPatch.body);

    const invalidPart = await app.inject({
      method: 'POST', url: '/parts', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Pièce invalide', stock: 'beaucoup' },
    });
    assert.equal(invalidPart.statusCode, 400, invalidPart.body);
    const validPart = await app.inject({
      method: 'POST', url: '/parts', headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Pièce test intégration', stock: '2', sellingPrice: '12.50', saleCoefficientPercent: '0' },
    });
    assert.equal(validPart.statusCode, 201, validPart.body);
    const partId = validPart.json().id;
    const partNamePatch = await app.inject({
      method: 'PATCH', url: `/parts/${partId}`, headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Pièce test intégration modifiée' },
    });
    assert.equal(partNamePatch.statusCode, 200, partNamePatch.body);
    assert.equal(Number(partNamePatch.json().stock), 2, 'omitting stock must preserve existing stock');
    assert.equal(Number(partNamePatch.json().selling_price), 12.5, 'omitting sellingPrice must preserve existing price');
    const zeroStockPatch = await app.inject({
      method: 'PATCH', url: `/parts/${partId}`, headers: { authorization: `Bearer ${owner.token}` },
      payload: { stock: 0 },
    });
    assert.equal(zeroStockPatch.statusCode, 200, zeroStockPatch.body);
    assert.equal(Number(zeroStockPatch.json().stock), 0, 'an explicit zero stock must not be rewritten');
    const invalidPartPrice = await app.inject({
      method: 'POST', url: `/parts/${validPart.json().id}/prices`,
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { supplierId: 'not-a-uuid', purchasePrice: 'inconnu' },
    });
    assert.equal(invalidPartPrice.statusCode, 400, invalidPartPrice.body);

    const quoteResponse = await app.inject({
      method: 'POST', url: '/quotes', headers: { authorization: `Bearer ${owner.token}` },
      payload: {
        clientId, intervention: 'Prestation test intégration', items: [{ label: 'Prestation test', quantity: 1, unitCost: 10, unitPrice: 100 }],
        vatRate: 20, urssafRate: 0, finalPriceTtc: 120, allowLoss: true, sendEmail: false,
      },
    });
    assert.equal(quoteResponse.statusCode, 201, quoteResponse.body);
    const quote = quoteResponse.json();
    const invalidQuotePatch = await app.inject({
      method: 'PATCH', url: `/quotes/${quote.id}`, headers: { authorization: `Bearer ${owner.token}` },
      payload: { vatRate: 'pas-un-nombre' },
    });
    assert.equal(invalidQuotePatch.statusCode, 400, invalidQuotePatch.body);
    const crossTenantQuotePatch = await app.inject({
      method: 'PATCH', url: `/quotes/${quote.id}`, headers: { authorization: `Bearer ${other.token}` },
      payload: { intervention: 'Modification étrangère' },
    });
    assert.equal(crossTenantQuotePatch.statusCode, 404, crossTenantQuotePatch.body);
    const otherQuotes = await app.inject({ method: 'GET', url: '/quotes', headers: { authorization: `Bearer ${other.token}` } });
    assert.equal(otherQuotes.statusCode, 200, otherQuotes.body);
    assert.equal(otherQuotes.json().some(document => document.id === quote.id), false);

    const invoiceResponse = await app.inject({
      method: 'POST', url: `/quotes/${quote.id}/invoice`, headers: { authorization: `Bearer ${owner.token}` },
      payload: { dueAt: '2027-01-15', reminderIntervalDays: 0, sendEmail: false },
    });
    assert.equal(invoiceResponse.statusCode, 200, invoiceResponse.body);
    const paymentResponse = await app.inject({
      method: 'POST', url: `/invoices/${quote.id}/payments`, headers: { authorization: `Bearer ${owner.token}` },
      payload: { amount: '120.00', paymentMethod: 'transfer' },
    });
    assert.equal(paymentResponse.statusCode, 201, paymentResponse.body);
    assert.equal(paymentResponse.json().status, 'paid');
    const paymentHistory = await app.inject({
      method: 'GET', url: `/invoices/${quote.id}/payments`, headers: { authorization: `Bearer ${owner.token}` },
    });
    assert.equal(paymentHistory.statusCode, 200, paymentHistory.body);
    assert.equal(paymentHistory.json().payments.length, 1);
    const accountingSummary = await app.inject({
      method: 'GET', url: `/accounting/summary?year=${new Date().getFullYear()}`, headers: { authorization: `Bearer ${owner.token}` },
    });
    assert.equal(accountingSummary.statusCode, 200, accountingSummary.body);
    assert.ok(Number(accountingSummary.json().invoices.revenue_ht) >= 99.99, 'a 120 € paid invoice at 20% VAT contributes 100 € HT');
    const invoices = await app.inject({ method: 'GET', url: '/quotes', headers: { authorization: `Bearer ${owner.token}` } });
    assert.ok(invoices.json().some(document => document.id === quote.id && document.document_type === 'invoice'));
    const crossTenantInvoice = await app.inject({
      method: 'POST', url: `/quotes/${quote.id}/invoice`, headers: { authorization: `Bearer ${other.token}` },
      payload: { dueAt: '2027-01-15', sendEmail: false },
    });
    assert.equal(crossTenantInvoice.statusCode, 404);
  });

  test('WebAuthn accepte un GET same-origin sans Origin uniquement sur l’hôte autorisé', async () => {
    const allowed = await app.inject({
      method: 'GET', url: '/auth/webauthn/authenticate/options',
      headers: { host: 'aurion.integration.test' },
    });
    assert.equal(allowed.statusCode, 200, allowed.body);
    assert.equal(allowed.json().rpId, 'aurion.integration.test');

    const forbidden = await app.inject({
      method: 'GET', url: '/auth/webauthn/authenticate/options',
      headers: { host: 'aurion.integration.test', origin: 'https://attacker.example.test' },
    });
    assert.equal(forbidden.statusCode, 403, forbidden.body);
  });

  test('la configuration Stripe de test a bien été initialisée', async () => {
    assert.equal(await legalDocumentsReadyForContracts(ciLegalFixtureVersion), true, 'documents contractuels de fixture CI disponibles');
    assert.ok((await db.query('select 1')).rowCount === 1);
  });

  test.after(async () => {
    for (const organizationId of createdOrganizations) {
      // RLS 074 : les cascades de suppression traversent les tables protégées dans le contexte de l'organisation.
      await db.withTenant(organizationId, () => db.query('delete from organizations where id=$1', [organizationId])).catch(() => {});
    }
    for (const userId of createdUsers) await db.query('delete from users where id=$1', [userId]).catch(() => {});
    await db.query('delete from legal_documents where version=$1', [ciLegalFixtureVersion]).catch(() => {});
    await ensureLegalDocuments().catch(() => {});
    await app.close();
    await db.db.end();
  });
}
