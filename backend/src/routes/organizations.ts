import type { FastifyInstance } from "fastify";
import { query } from "../db.js";
import { organizationSchema } from "../services/validation.js";
import { applyConfigurationQuestionnaire, syncPrimaryActivityFromOrganization } from "../services/configuration-sync.js";
import { isOwnerLegalFormAllowed, isEIJuridique, OWNER_LEGAL_FORM_REFUSAL } from "../services/fiscal-detection.js";
import { lookupFrenchCompany, searchFrenchCompaniesByName } from "../services/public-registry.js";
import { randomUUID } from "node:crypto";
import { readPrivateObject, writePrivateObject, deletePrivateObject, logoImageType } from "../services/storage.js";

const LOGO_MAX_BYTES = 2 * 1024 * 1024;
/** Type réel du logo d'après sa signature binaire — implémentation partagée avec les services de documents. */
export { logoImageType };

export async function organizationRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.requireAuth);

  app.get("/organization", async (request, reply) => {
    // Lot 3 — GET sans écriture : la synchronisation d'activité se fait au PATCH.
    const r = await query(
      `select id,name,activity,custom_activity,siren,siret,legal_form,address,postal_code,city,website,configuration_data,configuration_incomplete,vl_option,vl_verified,to_char(vl_effective_from,'YYYY-MM-DD') as vl_effective_from,urssaf_periodicity,to_char(urssaf_periodicity_effective_from,'YYYY-MM-DD') as urssaf_periodicity_effective_from,urssaf_periodicity_changed_at,identity_source,identity_checked_at,(logo_key is not null) as has_logo,created_at,updated_at
       from organizations where id=$1`,
      [request.auth!.organizationId],
    );
    if (!r.rowCount) return reply.code(404).send({ error: "NOT_FOUND" });
    return r.rows[0];
  });

  app.patch("/organization", async (request, reply) => {
    const parsed = organizationSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "INVALID_INPUT" });

    // Bloc 7 (recentrage micro-entreprise) : la forme juridique du compte de l'entrepreneur
    // est exclusivement une entreprise individuelle. Une société (SAS, SARL, EURL, SA, SCI…)
    // est refusée explicitement, sans conversion automatique ; les sociétés restent acceptées
    // comme clients ou fournisseurs.
    const legalFormInput = String((parsed.data as any).legalForm || '').trim();
    if (legalFormInput && !isOwnerLegalFormAllowed(legalFormInput)) {
      return reply.code(422).send({ error: "LEGAL_FORM_OUT_OF_SCOPE", message: OWNER_LEGAL_FORM_REFUSAL });
    }

    const d = parsed.data;
    // Prompt 01 — provenance de l'identité légale : la source est déclarée par l'interface
    // ('registre-public' quand les propositions du registre sont appliquées) ou déduite
    // honnêtement ('saisie manuelle'). Jamais de fausse provenance : sans changement des
    // champs d'identité, la provenance existante reste inchangée.
    const IDENTITY_SOURCES = ['registre-public', 'saisie manuelle', 'import'] as const;
    const declaredIdentitySource = (d as any).identitySource !== undefined ? String((d as any).identitySource) : null;
    const identitySource = declaredIdentitySource && (IDENTITY_SOURCES as readonly string[]).includes(declaredIdentitySource)
      ? declaredIdentitySource
      : 'saisie manuelle';
    // Bloc 9 — options fiscales déclarées (versement libératoire, périodicité URSSAF).
    // Les changements sont horodatés dans fiscal_options_history (reconstitution historique,
    // mise à jour en cours d'année) ; aucune détection automatique au SIRET.
    const before = (await query(
      `select vl_option,vl_verified,to_char(vl_effective_from,'YYYY-MM-DD') as vl_effective_from,urssaf_periodicity,to_char(urssaf_periodicity_effective_from,'YYYY-MM-DD') as urssaf_periodicity_effective_from,name,activity,custom_activity,siren,siret,legal_form,address,postal_code,city,website from organizations where id=$1`,
      [request.auth!.organizationId],
    )).rows[0];
    if (!before) return reply.code(404).send({ error: "NOT_FOUND" });
    // Lot 3 — PATCH non destructif : absent = conservé ; chaîne vide explicite = effacement
    // des seuls champs facultatifs. name/activity vides sont refusés par le schéma.
    // Capturer les champs d'identité fournis AVANT la mutation keep() ci-dessous,
    // sinon identitySupplied serait toujours vrai (d === parsed.data).
    const identitySupplied = ['name','activity','customActivity','legalForm','siren','siret','address','postalCode','city'].some(k => (parsed.data as any)[k] !== undefined);
    const keep = (value: unknown, current: unknown) => value === undefined ? (current ?? "") : value;
    (d as any).name = keep(d.name, before.name);
    (d as any).activity = keep(d.activity, before.activity);
    (d as any).customActivity = keep((d as any).customActivity, before.custom_activity);
    (d as any).siren = keep(d.siren, before.siren);
    (d as any).siret = keep(d.siret, before.siret);
    (d as any).legalForm = keep((d as any).legalForm, before.legal_form);
    (d as any).address = keep((d as any).address, before.address);
    (d as any).postalCode = keep((d as any).postalCode, before.postal_code);
    (d as any).city = keep((d as any).city, before.city);
    (d as any).website = keep((d as any).website, before.website);
    const vlOption = (d as any).vlOption !== undefined ? (d as any).vlOption : (before?.vl_option || 'inconnu');
    const vlVerified = (d as any).vlVerified !== undefined ? Boolean((d as any).vlVerified) : Boolean(before?.vl_verified);
    const vlEffectiveFrom = (d as any).vlEffectiveFrom !== undefined ? ((d as any).vlEffectiveFrom || null) : (before?.vl_effective_from || null);
    if ((d as any).vlEffectiveFrom && vlOption !== 'oui') {
      return reply.code(400).send({ error: 'INVALID_INPUT', message: 'La date d’effet du versement libératoire n’est enregistrée que si l’option est déclarée « oui ».' });
    }
    const urssafPeriodicity = (d as any).urssafPeriodicity !== undefined ? ((d as any).urssafPeriodicity || null) : (before?.urssaf_periodicity || null);
    const urssafPeriodicityFrom = (d as any).urssafPeriodicityEffectiveFrom !== undefined ? ((d as any).urssafPeriodicityEffectiveFrom || null) : (before?.urssaf_periodicity_effective_from || null);
    if (urssafPeriodicity && !urssafPeriodicityFrom) {
      return reply.code(400).send({ error: 'INVALID_INPUT', message: 'Indiquez la date d’effet de la périodicité URSSAF (mensuelle ou trimestrielle).' });
    }
    const r = await query(
      `update organizations
       set name=$1,activity=$2,custom_activity=nullif($3,''),
           siren=nullif($4,''),siret=nullif($5,''),legal_form=nullif($6,''),address=nullif($7,''),postal_code=nullif($8,''),city=nullif($9,''),website=nullif($10,''),configuration_data=coalesce($11::jsonb,configuration_data),configuration_incomplete=coalesce($12,configuration_incomplete),updated_at=now(),
           vl_option=$13,vl_verified=$14,vl_effective_from=$15::date,
           urssaf_periodicity=$16::varchar,urssaf_periodicity_effective_from=$17::date,
           urssaf_periodicity_changed_at=case when $16::varchar is not null and $16::varchar is distinct from $18::varchar then now() else urssaf_periodicity_changed_at end,
           identity_source=case when ($4::varchar is distinct from $20::varchar or $5::varchar is distinct from $21::varchar or $1::varchar is distinct from $22::varchar or $6::varchar is distinct from $23::varchar or $7::varchar is distinct from $24::varchar)
                                then coalesce($19::varchar,'saisie manuelle') else identity_source end,
           identity_checked_at=case when $19::varchar='registre-public' and ($4::varchar is distinct from $20::varchar or $5::varchar is distinct from $21::varchar or $1::varchar is distinct from $22::varchar or $6::varchar is distinct from $23::varchar or $7::varchar is distinct from $24::varchar)
                                then now() else identity_checked_at end
       where id=$25
       returning id,name,activity,custom_activity,siren,siret,legal_form,address,postal_code,city,website,configuration_data,configuration_incomplete,vl_option,vl_verified,to_char(vl_effective_from,'YYYY-MM-DD') as vl_effective_from,urssaf_periodicity,to_char(urssaf_periodicity_effective_from,'YYYY-MM-DD') as urssaf_periodicity_effective_from,urssaf_periodicity_changed_at,identity_source,identity_checked_at,(logo_key is not null) as has_logo,updated_at`,
      [
        d.name,
        d.activity,
        d.customActivity || "",
        d.siren || "",
        d.siret || "",
        (d as any).legalForm || "",
        (d as any).address || "",
        (d as any).postalCode || "",
        (d as any).city || "",
        (d as any).website || "",
        (d as any).configurationData === undefined ? null : JSON.stringify((d as any).configurationData),
        (d as any).configurationIncomplete === undefined ? null : d.configurationIncomplete,
        vlOption,
        vlVerified,
        vlEffectiveFrom,
        urssafPeriodicity,
        urssafPeriodicityFrom,
        before?.urssaf_periodicity ?? null,
        declaredIdentitySource ? identitySource : null,
        before?.siren ?? null,
        before?.siret ?? null,
        before?.name ?? null,
        before?.legal_form ?? null,
        before?.address ?? null,
        request.auth!.organizationId,
      ],
    );

    if (!r.rowCount) return reply.code(404).send({ error: "NOT_FOUND" });
    // Bloc 9 — journal d'historique : uniquement sur CHANGEMENT effectif (jamais d'écriture répétée).
    const historyRows: Array<[string, string, string | null]> = [];
    if (vlOption !== (before?.vl_option || 'inconnu')) historyRows.push(['vl_option', vlOption, vlEffectiveFrom]);
    if (urssafPeriodicity && urssafPeriodicity !== (before?.urssaf_periodicity || null)) historyRows.push(['urssaf_periodicity', urssafPeriodicity, urssafPeriodicityFrom]);
    for (const [field, value, effective] of historyRows) {
      await query('insert into fiscal_options_history(organization_id,field,value,effective_from,source) values($1,$2,$3,coalesce($4::date,current_date),$5)',
        [request.auth!.organizationId, field, value, effective, vlOption === value || field === 'urssaf_periodicity' ? 'déclaration utilisateur (parcours/paramètres)' : 'déclaration utilisateur']);
    }
    // Prompt 01 — historique des identifiants légaux (103) : une ligne par champ d'identité
    // réellement modifié (ancienne valeur → nouvelle valeur, source déclarée, acteur
    // identifié). Jamais d'écriture sans changement ; aucune réécriture de l'historique.
    const identityHistory: Array<[string, unknown, unknown]> = [
      ['name', before?.name, d.name],
      ['siren', before?.siren, d.siren || null],
      ['siret', before?.siret, d.siret || null],
      ['legal_form', before?.legal_form, (d as any).legalForm || null],
      ['address', before?.address, (d as any).address || null],
    ];
    const identityChanged = identityHistory.some(([, o, n]) => String(o ?? '') !== String(n ?? ''));
    if (identityChanged) {
      for (const [field, oldValue, newValue] of identityHistory) {
        if (String(oldValue ?? '') === String(newValue ?? '')) continue;
        await query(
          'insert into organization_identity_history(organization_id,field,old_value,new_value,source,actor_id) values($1,$2,$3,$4,$5,$6)',
          [request.auth!.organizationId, field, oldValue == null ? null : String(oldValue), newValue == null ? null : String(newValue), identitySource, request.auth!.userId],
        );
      }
    }
    if (identitySupplied) await syncPrimaryActivityFromOrganization(request.auth!.organizationId, { forceIdentity: true });
    if ((d as any).configurationData !== undefined) await applyConfigurationQuestionnaire(request.auth!.organizationId, (d as any).configurationData);
    const fresh = await query(
      `select id,name,activity,custom_activity,siren,siret,legal_form,address,postal_code,city,website,configuration_data,configuration_incomplete,vl_option,vl_verified,to_char(vl_effective_from,'YYYY-MM-DD') as vl_effective_from,urssaf_periodicity,to_char(urssaf_periodicity_effective_from,'YYYY-MM-DD') as urssaf_periodicity_effective_from,urssaf_periodicity_changed_at,identity_source,identity_checked_at,(logo_key is not null) as has_logo,created_at,updated_at
       from organizations where id=$1`,
      [request.auth!.organizationId],
    );
    return fresh.rows[0] ?? r.rows[0];
  });

  // Détection du registre public pour le COMPTE DE L'ENTREPRENEUR (parcours + Paramètres).
  // Bloc 7 : une entreprise détectée dont la forme juridique n'est pas une entreprise
  // individuelle est refusée explicitement (statut « out_of_scope »), sans préremplissage
  // ni conversion automatique. La détection des fournisseurs (GET /suppliers/lookup) reste
  // ouverte à toutes les formes juridiques : les sociétés restent des tiers professionnels.
  app.get("/organization/registry-lookup", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (r, reply) => {
    const id = String((r.query as any)?.identifier || '').trim();
    const digits = id.replace(/[\s.]/g, '');
    try {
      if (/^\d+$/.test(digits)) {
        const result = await lookupFrenchCompany(digits);
        if (result && !isEIJuridique(String(result.legalFormCode || ''))) {
          return {
            status: 'out_of_scope',
            company: null,
            message: `${result.legalName || 'Cette entreprise'} est enregistrée comme « ${result.legalForm || result.legalFormCode} » : ${OWNER_LEGAL_FORM_REFUSAL}`,
          };
        }
        return { company: result, status: result ? (result.closed ? 'closed' : result.establishmentClosed ? 'establishment_closed' : 'found') : 'not_found' };
      }
      const results = await searchFrenchCompaniesByName(id);
      return {
        results: results.map(x => ({ ...x, outOfScope: !isEIJuridique(String(x.legalFormCode || '')) })),
        status: results.length ? 'found' : 'not_found',
      };
    }
    catch (e: any) {
      const code = String(e?.code || '');
      if (code === 'REGISTRY_INVALID_IDENTIFIER') return reply.code(400).send({ error: 'INVALID_IDENTIFIER', status: 'invalid', message: String(e.message) });
      if (code === 'REGISTRY_RATE_LIMITED') return reply.code(429).send({ error: 'REGISTRY_RATE_LIMITED', status: 'unavailable', message: 'Le registre public limite temporairement les requêtes. Réessayez dans quelques secondes.' });
      r.log.warn({ code: code || 'REGISTRY_UNAVAILABLE' }, 'owner registry lookup failed');
      return reply.code(503).send({ error: 'REGISTRY_UNAVAILABLE', status: 'unavailable', message: 'Le registre public est momentanément indisponible. Vous pouvez saisir les informations manuellement.' });
    }
  });

  // Logo de l'entreprise (parcours d'accueil et Paramètres) : facultatif, jamais bloquant.
  app.get("/organization/logo", async (request, reply) => {
    const key = (await query("select logo_key from organizations where id=$1", [request.auth!.organizationId])).rows[0]?.logo_key;
    if (!key) return reply.code(404).send({ error: "NOT_FOUND", message: "Aucun logo enregistré." });
    try {
      const bytes = await readPrivateObject(String(key));
      const type = logoImageType(bytes);
      if (!type) return reply.code(404).send({ error: "NOT_FOUND" });
      return reply.header("Content-Type", type.mime).header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff").send(bytes);
    } catch { return reply.code(404).send({ error: "NOT_FOUND", message: "Logo introuvable." }); }
  });
  app.post("/organization/logo", { config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (request, reply) => {
    let part: any;
    try { part = await (request as any).file({ limits: { fileSize: LOGO_MAX_BYTES, files: 1 } }); } catch { return reply.code(400).send({ error: "INVALID_IMAGE", message: "Choisissez une image PNG ou JPEG de 2 Mo au maximum." }); }
    if (!part) return reply.code(400).send({ error: "INVALID_IMAGE", message: "Aucun fichier reçu." });
    const bytes: Buffer = await part.toBuffer().catch(() => Buffer.alloc(0));
    if (part.file?.truncated || bytes.length > LOGO_MAX_BYTES) return reply.code(413).send({ error: "FILE_TOO_LARGE", message: "Le logo dépasse 2 Mo." });
    const type = logoImageType(bytes);
    // Correctif 078 (D-b) : le WebP est refusé avec message — il n'est pas affichable par les moteurs PDF/DOCX/ODT.
    if (!type || type.mime === "image/webp") return reply.code(400).send({ error: "INVALID_IMAGE", message: "Format refusé : le logo doit être un PNG ou un JPEG — le WebP ne peut pas être affiché sur les documents PDF, DOCX et ODT (le SVG n’est pas accepté)." });
    const org = request.auth!.organizationId;
    const key = `private/${org}/logo-${randomUUID()}${type.ext}`;
    await writePrivateObject(key, bytes, type.mime);
    const old = (await query("select logo_key from organizations where id=$1", [org])).rows[0]?.logo_key;
    await query("update organizations set logo_key=$1,updated_at=now() where id=$2", [key, org]);
    if (old) { try { await deletePrivateObject(String(old)); } catch { /* ancien fichier déjà absent */ } }
    return { ok: true, hasLogo: true, mime: type.mime, size: bytes.length };
  });
  // Logo PAR ACTIVITÉ (133) : même contrat que le logo d'organisation
  // (PNG/JPEG, 2 Mo, signature binaire vérifiée, WebP/SVG refusés), mais
  // cloisonné par organisation ET par activité. Sans logo d'activité,
  // les documents retombent sur le logo de l'organisation (repli).
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ownedActivity = async (request: any, reply: any) => {
    const id = String(request.params?.id || "");
    if (!UUID_RE.test(id)) { reply.code(400).send({ error: "INVALID_INPUT" }); return null; }
    const row = (await query("select id,name,logo_key from activities where id=$1 and organization_id=$2", [id, request.auth!.organizationId])).rows[0];
    if (!row) { reply.code(404).send({ error: "NOT_FOUND" }); return null; }
    return row;
  };
  app.get("/activities/:id/logo", async (request, reply) => {
    const activity = await ownedActivity(request, reply); if (!activity) return;
    if (!activity.logo_key) return reply.code(404).send({ error: "NO_ACTIVITY_LOGO", message: "Aucun logo propre à cette activité : le logo de l’entreprise est utilisé." });
    try {
      const bytes = await readPrivateObject(String(activity.logo_key));
      const type = logoImageType(bytes);
      if (!type) return reply.code(404).send({ error: "NOT_FOUND" });
      return reply.header("Content-Type", type.mime).header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff").send(bytes);
    } catch { return reply.code(404).send({ error: "NOT_FOUND", message: "Logo introuvable." }); }
  });
  app.post("/activities/:id/logo", { config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (request, reply) => {
    const activity = await ownedActivity(request, reply); if (!activity) return;
    let part: any;
    try { part = await (request as any).file({ limits: { fileSize: LOGO_MAX_BYTES, files: 1 } }); } catch { return reply.code(400).send({ error: "INVALID_IMAGE", message: "Choisissez une image PNG ou JPEG de 2 Mo au maximum." }); }
    if (!part) return reply.code(400).send({ error: "INVALID_IMAGE", message: "Aucun fichier reçu." });
    const bytes: Buffer = await part.toBuffer().catch(() => Buffer.alloc(0));
    if (part.file?.truncated || bytes.length > LOGO_MAX_BYTES) return reply.code(413).send({ error: "FILE_TOO_LARGE", message: "Le logo dépasse 2 Mo." });
    const type = logoImageType(bytes);
    if (!type || type.mime === "image/webp") return reply.code(400).send({ error: "INVALID_IMAGE", message: "Format refusé : le logo doit être un PNG ou un JPEG — le WebP ne peut pas être affiché sur les documents PDF, DOCX et ODT (le SVG n’est pas accepté)." });
    const org = request.auth!.organizationId;
    const key = `private/${org}/activity-${activity.id}-logo-${randomUUID()}${type.ext}`;
    await writePrivateObject(key, bytes, type.mime);
    const updated = await query("update activities set logo_key=$1,updated_at=now() where id=$2 and organization_id=$3 returning id", [key, activity.id, org]);
    if (!updated.rowCount) { try { await deletePrivateObject(key); } catch { /* déjà absent */ } return reply.code(404).send({ error: "NOT_FOUND" }); }
    if (activity.logo_key && activity.logo_key !== key) { try { await deletePrivateObject(String(activity.logo_key)); } catch { /* ancien fichier déjà absent */ } }
    return { ok: true, activityId: activity.id, hasLogo: true, mime: type.mime, size: bytes.length };
  });
  app.delete("/activities/:id/logo", async (request, reply) => {
    const activity = await ownedActivity(request, reply); if (!activity) return;
    await query("update activities set logo_key=null,updated_at=now() where id=$1 and organization_id=$2", [activity.id, request.auth!.organizationId]);
    if (activity.logo_key) { try { await deletePrivateObject(String(activity.logo_key)); } catch { /* déjà absent */ } }
    return { ok: true, activityId: activity.id, hasLogo: false };
  });

  app.delete("/organization/logo", async request => {
    const org = request.auth!.organizationId;
    const old = (await query("update organizations o set logo_key=null,updated_at=now() from (select logo_key from organizations where id=$1) prev where o.id=$1 returning prev.logo_key", [org])).rows[0]?.logo_key;
    if (old) { try { await deletePrivateObject(String(old)); } catch { /* déjà absent */ } }
    return { ok: true, hasLogo: false };
  });
}
