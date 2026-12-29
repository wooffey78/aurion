import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from '../db.js';
import { loadSignature, saveSignature, renderSignature } from '../services/signature.js';
import { companyDisplayName } from '../services/company.js';
import { computeMentions } from '../services/mentions.js';
import { profileFor } from '../services/profiles.js';

const short = (n: number) => z.string().trim().max(n).optional();
export async function settingsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  const canEdit = (r: any) => ['owner', 'admin'].includes(r.auth!.role);

  // ---- signature d'e-mail (utilisée automatiquement pour devis, factures, rendez-vous, rappels)
  app.get('/settings/email-signature', async r => {
    const org = r.auth!.organizationId;
    const activityId = z.string().uuid().safeParse((r.query as any)?.activityId).data || null;
    const sig = await loadSignature(org, activityId);
    return { signature: sig, preview: renderSignature(sig, await companyDisplayName(org, activityId)).trim() };
  });
  app.put('/settings/email-signature', async (r, reply) => {
    if (!canEdit(r)) return reply.code(403).send({ error: 'FORBIDDEN' });
    const p = z.object({ enabled: z.boolean().optional(), firstName: short(120), lastName: short(120), jobTitle: short(160), company: short(200), phone: short(60), website: short(240), address: short(300), extra: short(600), includeQuotes: z.boolean().optional(), includeInvoices: z.boolean().optional(), includeProfessional: z.boolean().optional(), publicEmail: short(254), activityId: z.string().uuid().optional() }).safeParse(r.body);
    if (!p.success) return reply.code(400).send({ error: 'INVALID_INPUT' });
    // Lot 3 — absent = conservé (signature actuelle), vide explicite = effacé.
    const org = r.auth!.organizationId;
    const { publicEmail, activityId, ...fields } = p.data as any;
    // Lot 5 (point 6) : l'e-mail public est persisté par activité dans
    // site_channels (jamais dans la signature ni depuis l'e-mail de connexion).
    if (publicEmail !== undefined) {
      const email = String(publicEmail).trim().toLowerCase();
      if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))) return reply.code(400).send({ error: 'INVALID_INPUT', message: "L'adresse e-mail publique est invalide." });
      if (!activityId) return reply.code(400).send({ error: 'INVALID_INPUT', message: "Sélectionnez l'activité pour enregistrer son e-mail public." });
      const a = (await query('select code,name from activities where id=$1 and organization_id=$2', [activityId, org])).rows[0];
      if (!a) return reply.code(404).send({ error: 'NOT_FOUND' });
      // Même règle que business.ts : recherche par (organization_id,
      // activity_id), jamais de réaffectation par collision de code, et un
      // e-mail vide sans canal existant ne crée pas de canal fantôme.
      const existing = (await query('select id from site_channels where organization_id=$1 and activity_id=$2 order by active desc,updated_at desc limit 1', [org, activityId])).rows[0];
      if (existing) {
        await query('update site_channels set contact_email=$1,updated_at=now() where id=$2 and organization_id=$3 and activity_id=$4', [email || null, existing.id, org, activityId]);
      } else if (email) {
        const base = (String(a.code || '').trim() || 'activity').slice(0, 40);
        const suffix = String(activityId).replace(/-/g, '');
        const candidates = [base, `${base.slice(0, 31)}-${suffix.slice(0, 8)}`, `${base.slice(0, 27)}-${suffix.slice(0, 12)}`, `activity-${suffix.slice(0, 31)}`];
        for (const code of [...new Set(candidates)]) {
          const inserted = await query(`insert into site_channels(organization_id,activity_id,code,label,contact_email,active) values($1,$2,$3,$4,$5,true)
            on conflict(organization_id,code) do nothing returning id`,
            [org, activityId, code.slice(0, 40), String(a.name || 'Activité').slice(0, 120), email]);
          if (inserted.rows[0]) break;
          const raced = (await query('select id from site_channels where organization_id=$1 and activity_id=$2 order by active desc,updated_at desc limit 1', [org, activityId])).rows[0];
          if (raced) {
            await query('update site_channels set contact_email=$1,updated_at=now() where id=$2 and organization_id=$3 and activity_id=$4', [email, raced.id, org, activityId]);
            break;
          }
        }
      }
    }
    const current = await loadSignature(org, activityId || null);
    await saveSignature(org, { ...(current || { enabled: true }), ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) } as any);
    const saved = await loadSignature(org, activityId || null);
    return { ok: true, signature: saved, preview: renderSignature(saved, await companyDisplayName(org, activityId || null)).trim() };
  });

  // ---- synchronisation globale du compte : une seule version serveur pour toutes les données persistées
  app.get('/sync/version', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (r, reply) => {
    const row = (await query('select revision, updated_at from account_sync_versions where organization_id=$1', [r.auth!.organizationId])).rows[0];
    const payload = { revision: Number(row?.revision || 0), updatedAt: row?.updated_at || null, organizationId: r.auth!.organizationId, userId: r.auth!.userId };
    const etag = '"' + createHash('sha256').update(JSON.stringify(payload)).digest('base64url') + '"';
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    const requested = String(r.headers['if-none-match'] || '').split(',').map(x => x.trim());
    if (requested.includes('*') || requested.includes(etag)) return reply.code(304).send();
    return reply.send(payload);
  });

  // ---- brouillon de devis/facture synchronisé entre appareils, cloisonné par compte et entreprise
  app.get('/settings/draft', async r => {
    const row = (await query<{ payload: unknown; updated_at: string }>(
      'select payload, updated_at from user_drafts where organization_id=$1 and user_id=$2 and draft_key=$3',
      [r.auth!.organizationId, r.auth!.userId, 'quote'],
    )).rows[0];
    return { draft: row?.payload ?? null, updatedAt: row?.updated_at ?? null };
  });
  app.put('/settings/draft', async (r, reply) => {
    const body = r.body as { payload?: unknown } | undefined;
    if (!body?.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) {
      return reply.code(400).send({ error: 'INVALID_DRAFT' });
    }
    let serialized: string;
    try { serialized = JSON.stringify(body.payload); } catch { return reply.code(400).send({ error: 'INVALID_DRAFT' }); }
    if (Buffer.byteLength(serialized, 'utf8') > 200_000) return reply.code(413).send({ error: 'DRAFT_TOO_LARGE' });
    await query(
      `insert into user_drafts(organization_id,user_id,draft_key,payload,updated_at)
       values($1,$2,$3,$4::jsonb,now())
       on conflict(organization_id,user_id,draft_key) do update set payload=excluded.payload,updated_at=now()`,
      [r.auth!.organizationId, r.auth!.userId, 'quote', serialized],
    );
    return { ok: true, updatedAt: new Date().toISOString() };
  });
  app.delete('/settings/draft', async r => {
    await query('delete from user_drafts where organization_id=$1 and user_id=$2 and draft_key=$3',
      [r.auth!.organizationId, r.auth!.userId, 'quote']);
    return { ok: true };
  });

  // ---- contrôle des mentions légales d'une activité (provenance de chaque mention)
  app.post('/documents/check-mentions', async (r, reply) => {
    const b: any = r.body || {};
    const org = r.auth!.organizationId;
    const a = (await query('select a.*,o.name company_name,o.siret,o.siren,(select profile_code from activity_profile_overrides where activity_id=a.id) profile_override from activities a join organizations o on o.id=a.organization_id where a.organization_id=$1 and ($2::uuid is null or a.id=$2) order by a.created_at limit 1', [org, b.activityId || null])).rows[0];
    if (!a) return reply.code(404).send({ error: 'NOT_FOUND' });
    const profile = profileFor(a.name, a.description || '', a.profile_override);
    const kind = b.kind === 'invoice' ? 'invoice' : 'quote';
    const mentions = computeMentions({ kind, profileCode: profile.code, company: { name: await companyDisplayName(org, a.id), siret: a.siret, siren: a.siren }, activity: a });
    return { kind, profile: profile.code, mentions, missing: mentions.filter(m => m.source === 'needs_confirmation').map(m => ({ key: m.key, note: m.note })) };
  });
}
