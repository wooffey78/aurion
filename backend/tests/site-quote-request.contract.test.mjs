// Demandes de devis du site public — règles vérifiées sans PostgreSQL :
// champs obligatoires, options non bloquantes, calcul en centimes, absence de prix d'achat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.NODE_ENV ||= 'test';
process.env.DATABASE_URL ||= 'postgresql://verify:verify@127.0.0.1:5432/aurion_verify';
process.env.JWT_SECRET ||= 'site-quote-test-secret-0123456789abcdef';
process.env.AURION_SUPPORT_EMAIL ||= 'support@example.invalid';
process.env.AURION_STORAGE_BACKEND ||= 'local';

const mod = await import('../dist/services/site-quote.js');
const route = readFileSync(new URL('../src/routes/site-public.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../migrations/127_admin_site_quotes.sql', import.meta.url), 'utf8');

const valid = {
  activite: 'easyfixit',
  nom: 'Coulibaly',
  prenom: 'Damien',
  email: 'client@example.com',
  modele: 'iPhone 15',
  reparations: ['Écran'],
};

test('une demande complète est acceptée, téléphone et message facultatifs', () => {
  const normalized = mod.normalizeSiteQuote(valid);
  assert.equal(normalized.activity, 'easyfixit');
  assert.equal(normalized.firstName, 'Damien');
  assert.equal(normalized.lastName, 'Coulibaly');
  assert.equal(normalized.phone, null);
  assert.equal(normalized.message, null);
  assert.deepEqual(normalized.repairs, ['Écran']);
});

test('nom, prénom, e-mail, modèle et réparation sont obligatoires', () => {
  const cases = [
    [{ ...valid, nom: '' }, 'MISSING_NAME'],
    [{ ...valid, prenom: '  ' }, 'MISSING_FIRST_NAME'],
    [{ ...valid, email: 'pas-un-email' }, 'INVALID_EMAIL'],
    [{ ...valid, modele: '' }, 'MISSING_MODEL'],
    [{ ...valid, reparations: [] }, 'MISSING_REPAIR'],
  ];
  for (const [body, code] of cases) {
    assert.throws(() => mod.normalizeSiteQuote(body), error => error instanceof mod.SiteQuoteError && error.code === code, code);
  }
});

test('téléphone et message manquants ou vides ne bloquent jamais', () => {
  for (const body of [
    { ...valid, telephone: '', message: '' },
    { ...valid, telephone: null, message: null },
    { ...valid, telephone: undefined, message: undefined },
  ]) {
    assert.doesNotThrow(() => mod.normalizeSiteQuote(body));
  }
});

test('une activité inconnue est refusée explicitement', () => {
  assert.throws(() => mod.normalizeSiteQuote({ ...valid, activite: 'autre' }), /Activité inconnue/);
});

test('EasyWeb-Dev : forfait de pages et tarif public de 90 € la page', () => {
  const normalized = mod.normalizeSiteQuote({ activite: 'easyweb', nom: 'Martin', prenom: 'Ada', email: 'ada@example.com', pages: 3 });
  assert.equal(normalized.activity, 'easyweb');
  assert.equal(normalized.pages, 3);
  const totals = mod.computeQuoteTotals([{ label: 'Page de site vitrine', quantity: 3, unitPriceHtCents: 9000 }], 0);
  assert.deepEqual(totals, { htCents: 27000, vatCents: 0, ttcCents: 27000 });
});

test('calcul en centimes : franchise à 0 % et arrondi demi-supérieur à 20 %', () => {
  const franchise = mod.computeQuoteTotals([{ label: 'Écran', quantity: 1, unitPriceHtCents: 12999 }], 0);
  assert.deepEqual(franchise, { htCents: 12999, vatCents: 0, ttcCents: 12999 });
  const vat = mod.computeQuoteTotals([{ label: 'Batterie', quantity: 1, unitPriceHtCents: 1999 }], 2000);
  // 1999 × 20 % = 399,8 → 400 centimes.
  assert.deepEqual(vat, { htCents: 1999, vatCents: 400, ttcCents: 2399 });
});

test('la vue publique ne contient ni prix d’achat ni marge', () => {
  const view = mod.publicRequestView({ id: 'r-1', status: 'pending', created_at: '2026-12-12T10:00:00Z' });
  assert.deepEqual(Object.keys(view).sort(), ['id', 'receivedAt', 'status']);
  assert.equal(JSON.stringify(view).includes('purchase'), false);
});

test('la route publique ne renvoie jamais le coût d’achat', () => {
  assert.doesNotMatch(route, /purchaseCostCents\s*:/);
  assert.match(route, /SITE_NOT_CONFIGURED/);
});

test('le schéma protège la demande : RLS, e-mail minuscule, coût privé', () => {
  assert.match(migration, /enable row level security/);
  assert.match(migration, /site_quote_requests_email_shape/);
  assert.match(migration, /purchase_cost_cents/);
});

test('132 répare le canal même si organisation créée après les seeds', () => {
  const m132 = readFileSync(new URL('../migrations/132_site_channel_messaging_repair.sql', import.meta.url), 'utf8');
  const profile = readFileSync(new URL('../src/services/business-profile.ts', import.meta.url), 'utf8');
  const mail = readFileSync(new URL('../src/services/mail.ts', import.meta.url), 'utf8');
  assert.match(m132, /wooffey78mlj85@gmail\.com/);
  assert.match(m132, /88848569500033/);
  assert.match(m132, /active=true/);
  // Lot 5 (point 6) : le ré-amorçage retrouve le canal par activité, ne
  // remplit que le vide pour le téléphone (coalesce/nullif), n'écrase ni ne
  // réinjecte l'e-mail public (écrit seulement à la création du canal, un
  // effacement volontaire NULL est respecté) ; le canal reste actif.
  assert.match(profile, /contact_phone=coalesce\(nullif\(contact_phone,''\),\$4\),\s+active=true/);
  assert.doesNotMatch(profile, /contact_email=coalesce/);
  assert.match(profile, /where organization_id=\$1 and activity_id=\$2/);
  assert.match(route, /88848569500033/);
  assert.match(mail, /platformMailSettings/);
  assert.match(mail, /via: 'platform'/);
});
