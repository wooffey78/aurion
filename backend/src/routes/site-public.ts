// Site public (Netlify) → Aurion. Plugin SANS authentification : l'autorisation est portée
// par le canal public actif, l'origine déclarée et le rate-limit.
//
// Le site envoie exactement :
//   { activite, nom, prenom, email, telephone, modele, reparations:[...], message }
// vers /api/public/site/quote-requests. Le plugin est enregistré deux fois (racine et /api)
// pour accepter les deux formes d'URL sans réécriture côté hébergeur.
//
// Aucune réponse publique ne contient le prix d'achat, la marge ou une note interne.
import type { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';
import { adminQuery, adminTransaction } from '../db.js';
import { config } from '../config.js'; import { sendConfiguredPlatformMail } from '../services/platform-mailer.js'; const DEVIS_NOTIFICATION_EMAILS = ['contact@easyfixit-smartphone.com', 'easyfixit.reparation@gmail.com']; async function notifyQuoteRequest(input: any, id: string) { const lines = ['Nouvelle demande de devis recue depuis le site EasyFixit.', '', 'Reference : ' + id, 'Client : ' + input.firstName + ' ' + input.lastName, 'Telephone : ' + input.phone, 'E-mail : ' + input.email, 'Activite : ' + input.activity, 'Modele : ' + input.model, 'Reparations : ' + (Array.isArray(input.repairs) ? input.repairs.join(', ') : String(input.repairs || '')), 'Message : ' + (input.message || '-')]; const results = await Promise.allSettled(DEVIS_NOTIFICATION_EMAILS.map((to) => sendConfiguredPlatformMail({ to, replyTo: input.email, subject: 'Nouvelle demande de devis EasyFixit - ' + input.model, text: lines.join(String.fromCharCode(10)) }))); results.forEach((result, index) => { if (result.status === 'rejected') console.error('[site-public] notification devis echouee pour', DEVIS_NOTIFICATION_EMAILS[index], result.reason); }); }
import { normalizeSiteQuote, computeQuoteTotals, SiteQuoteError, SITE_REPAIR_LABELS, VAT_FRANCHISE_NOTICE } from '../services/site-quote.js';

const cents = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/** Canal public actif pour une activité. Un canal inactif ou absent ne sert aucune donnée. */
async function activeChannel(activity: string) {
  const orgFilter = config.AURION_SITE_ORGANIZATION_ID || null;
  // Priorité au filtre Render, puis repli strict sur l'organisation déclarée de
  // Damien (SIRET ou compte administrateur) : un UUID Render périmé ne doit plus
  // rompre le canal public alors que le canal actif existe en base.
  return (await adminQuery(
    `select c.id,c.organization_id,c.activity_id,c.code,c.label,c.public_origin,c.contact_email,c.contact_phone,
            a.name as activity_name,a.vat_rate,a.vat_regime
     from site_channels c
     join activities a on a.id=c.activity_id and a.organization_id=c.organization_id
     join organizations o on o.id=c.organization_id
     where c.code=$1 and c.active=true
       and (
         ($2::uuid is not null and c.organization_id=$2::uuid)
         or o.siret in ('88848569500033','888 485 695 00033')
         or o.siren='888485695'
         or exists (
           select 1 from organization_members m join users u on u.id=m.user_id
            where m.organization_id=c.organization_id and lower(u.email)='wooffey78mlj85@gmail.com'
         )
         or ($2::uuid is null and (select count(*) from organizations)=1)
       )
     order by case when $2::uuid is not null and c.organization_id=$2::uuid then 0 else 1 end,
              c.created_at
     limit 1`,
    [activity, orgFilter],
  )).rows[0] || null;
}

function originAllowed(channel: any, origin: string): boolean {
  if (!origin) return true; // envoi serveur à serveur : le rate-limit et le canal restent les gardes
  const declared = String(channel.public_origin || '').trim().replace(/\/$/, '');
  if (!declared) return true; // canal en cours de configuration : ne bloque pas la recette
  return declared === origin.replace(/\/$/, '');
}

export async function sitePublicRoutes(app: FastifyInstance) {
  // Catalogue public : libellés, garanties et prix publics validés. Jamais de coût d'achat.
  app.get('/public/site/catalog', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const activity = String((request.query as any)?.activite || (request.query as any)?.activity || 'easyfixit').toLowerCase();
    const channel = await activeChannel(activity);
    if (!channel) {
      return reply.code(503).send({
        error: 'SITE_NOT_CONFIGURED',
        message: 'Le canal public de cette activité n’est pas encore configuré dans Aurion.',
      });
    }
    const items = (await adminQuery(
      `select kind,code,label,public_price_ttc_cents,duration_minutes,warranty_months,sort_order
       from site_catalog_items
       where organization_id=$1 and activity_id=$2 and active=true
       order by kind desc,sort_order,label`,
      [channel.organization_id, channel.activity_id],
    )).rows.map((row: any) => ({
      kind: row.kind,
      code: row.code,
      label: row.label,
      // Prix public TTC. NULL = « sur devis », jamais un zéro trompeur.
      publicPriceTtcCents: cents(row.public_price_ttc_cents),
      durationMinutes: row.duration_minutes === null ? null : Number(row.duration_minutes),
      warrantyMonths: row.warranty_months === null ? null : Number(row.warranty_months),
    }));
    return {
      activity,
      label: channel.label,
      contactEmail: channel.contact_email,
      contactPhone: channel.contact_phone,
      franchiseVat: true,
      vatNotice: VAT_FRANCHISE_NOTICE,
      repairs: items.filter((item: any) => item.kind === 'repair'),
      models: items.filter((item: any) => item.kind === 'model'),
      knownRepairLabels: [...SITE_REPAIR_LABELS],
    };
  });

  app.post('/public/site/quote-requests', { config: { rateLimit: { max: 8, timeWindow: '10 minutes' } } }, async (request, reply) => {
    let input;
    try {
      input = normalizeSiteQuote(request.body);
    } catch (error) {
      if (error instanceof SiteQuoteError) {
        return reply.code(error.status).send({ error: error.code, message: error.message, details: error.details ?? null });
      }
      throw error;
    }

    const channel = await activeChannel(input.activity);
    if (!channel) {
      return reply.code(503).send({
        error: 'SITE_NOT_CONFIGURED',
        message: 'Le canal public de cette activité n’est pas encore configuré dans Aurion.',
      });
    }
    const origin = String(request.headers.origin || '').trim();
    if (!originAllowed(channel, origin)) {
      return reply.code(403).send({ error: 'ORIGIN_NOT_ALLOWED', message: 'Origine non autorisée pour ce canal.' });
    }

    const catalog = (await adminQuery(
      `select kind,label,public_price_ttc_cents,sort_order from site_catalog_items
       where organization_id=$1 and activity_id=$2 and active=true`,
      [channel.organization_id, channel.activity_id],
    )).rows;
    const priceByLabel = new Map<string, number | null>();
    for (const row of catalog) {
      if (row.kind === 'repair') priceByLabel.set(String(row.label).trim().toLowerCase(), cents(row.public_price_ttc_cents));
    }
    const pageItem = catalog.find((row: any) => row.kind === 'repair' && /^(page|site vitrine)$/i.test(String(row.label).trim()));

    let totals: { htCents: number; vatCents: number; ttcCents: number } | null = null;
    let pricingStatus: 'calculated' | 'to_quote' = 'to_quote';
    if (input.activity === 'easyweb') {
      const unit = cents(pageItem?.public_price_ttc_cents);
      const pages = input.pages ?? 1;
      if (unit !== null) {
        // Franchise : le prix public est TTC et HT à la fois.
        totals = computeQuoteTotals([{ label: input.repairs[0], quantity: pages, unitPriceHtCents: unit }], 0);
        pricingStatus = 'calculated';
      }
    } else {
      const amounts: number[] = [];
      let complete = true;
      for (const repair of input.repairs) {
        const price = priceByLabel.get(repair.trim().toLowerCase());
        if (price === null || price === undefined) { complete = false; break; }
        amounts.push(price);
      }
      if (complete && amounts.length) {
        totals = computeQuoteTotals(amounts.map((amount, index) => ({ label: input.repairs[index], quantity: 1, unitPriceHtCents: amount })), 0);
        pricingStatus = 'calculated';
      }
    }

    const fingerprint = crypto.createHash('sha256')
      .update([input.activity, input.email, input.model, input.repairs.join('|'), new Date().toISOString().slice(0, 10)].join('\n'))
      .digest('hex');
    // L'anti-doublon, la fiche client et la demande forment une seule transaction. Le verrou
    // sur l'empreinte empêche deux POST concurrents de créer deux fiches/devis identiques.
    const saved = await adminTransaction(async client => {
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`${channel.organization_id}:${fingerprint}`]);
      const duplicate = (await client.query(
        `select id,status,created_at from site_quote_requests
         where organization_id=$1 and request_fingerprint=$2 and status in ('pending','approved','sent')
           and created_at > now() - interval '30 days'
         order by created_at desc limit 1`,
        [channel.organization_id, fingerprint],
      )).rows[0];
      if (duplicate) return { duplicate, inserted: null };

      const existingClient = (await client.query(
        `select id from clients where organization_id=$1 and activity_id=$2 and lower(email)=lower($3)
         order by created_at asc limit 1 for update`,
        [channel.organization_id, channel.activity_id, input.email],
      )).rows[0];
      let clientId = existingClient?.id ? String(existingClient.id) : null;
      if (!clientId) {
        clientId = crypto.randomUUID();
        await client.query(
          `insert into clients(id,organization_id,activity_id,name,email,phone,address)
           values($1,$2,$3,$4,$5,$6,null)`,
          [clientId, channel.organization_id, channel.activity_id, `${input.firstName} ${input.lastName}`.trim(), input.email, input.phone],
        );
      } else {
        await client.query(`update clients set phone=coalesce(nullif(phone,''),$1),updated_at=now() where id=$2 and organization_id=$3`, [input.phone, clientId, channel.organization_id]);
      }
      const inserted = (await client.query(
        `insert into site_quote_requests(
           organization_id,activity_id,status,pricing_status,first_name,last_name,email,phone,model,repairs,message,pages,
           source_origin,request_fingerprint,total_ht_cents,total_vat_cents,total_ttc_cents,client_id
         ) values($1,$2,'pending',$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17)
         returning id,status,created_at`,
        [
          channel.organization_id, channel.activity_id, pricingStatus,
          input.firstName, input.lastName, input.email, input.phone, input.model,
          JSON.stringify(input.repairs), input.message, input.pages,
          origin || null, fingerprint,
          totals?.htCents ?? null, totals?.vatCents ?? null, totals?.ttcCents ?? null, clientId,
        ],
      )).rows[0];
      return { duplicate: null, inserted, clientId };
    });
    if (saved.duplicate) {
      return reply.code(202).send({ ok: true, requestId: saved.duplicate.id, status: saved.duplicate.status, duplicate: true });
    }
    const inserted = saved.inserted!; void notifyQuoteRequest(input, String(inserted.id)).catch((error) => console.error('[site-public] notification devis', error));

    // Réponse minimale : identifiant et statut. Aucun prix, aucun coût, aucune donnée interne.
    return reply.code(202).send({
      ok: true,
      requestId: inserted.id,
      status: inserted.status,
      message: 'Demande reçue. Le devis sera envoyé par e-mail après validation.',
    });
  });
}
