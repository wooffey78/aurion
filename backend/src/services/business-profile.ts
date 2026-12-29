// Initialisation idempotente du profil d'entreprise Damien Coulibaly :
// deux activités (EasyFixit, EasyWeb-Dev) dans la MÊME entreprise individuelle,
// franchise en base (art. L. 233-3 du CIBS), cotisations sur encaissé, atelier uniquement.
//
// Aucun prix de réparation n'est inventé : les lignes du catalogue public sont créées
// avec public_price_ttc_cents = NULL (« sur devis »). Seul le tarif EasyWeb-Dev est connu
// et fourni par l'entrepreneur : 90 € la page. Une valeur déjà saisie n'est jamais écrasée.

import { adminQuery } from '../db.js';
import { VAT_FRANCHISE_NOTICE } from './mentions.js';

export const BUSINESS_IDENTITY = {
  legalName: 'Coulibaly Damien',
  siren: '888485695',
  siret: '88848569500033',
  phone: '07 81 51 33 21',
  address: '5 rue Jacques Prévert',
  postalCode: '85300',
  city: 'Challans',
} as const;

export const SITE_ACTIVITIES_SEED = [
  {
    code: 'easyfixit',
    name: 'EasyFixit',
    description: 'Réparation de smartphones en atelier à Challans — écran, batterie, façade arrière.',
    email: 'contact@easyfixit-smartphone.com',
    origin: 'https://easyfixit.netlify.app',
    // Taux agrégé calculateur : 21,2 % micro-social BIC artisan + 0,3 % CFP
    // + 0,48 % taxe CMA = 21,98 % (ventilation seedée ci-dessous).
    urssafRate: 21.98,
    contributions: [
      { name: 'Cotisations sociales', rate: 21.2 },
      { name: 'Contribution à la formation professionnelle', rate: 0.3 },
      { name: 'Taxe CMA', rate: 0.48 },
    ],
  },
  {
    code: 'easyweb',
    name: 'EasyWeb-Dev',
    description: 'Création de sites vitrines pour TPE et indépendants — 90 € la page.',
    email: 'contact@easyweb-dev.com',
    origin: 'https://easyfixit.netlify.app',
    // Création de sites : prestations BNC non réglementées, taux social 2026.
    // Taux agrégé calculateur : 25,6 % micro-social + 0,2 % CFP = 25,8 %.
    urssafRate: 25.8,
    contributions: [
      { name: 'Cotisations sociales', rate: 25.6 },
      { name: 'Contribution à la formation professionnelle', rate: 0.2 },
    ],
  },
] as const;

const REPAIR_SEED = [
  { code: 'ecran', label: 'Écran', duration: 60, warranty: 6 },
  { code: 'batterie', label: 'Batterie', duration: 30, warranty: 3 },
  { code: 'facade-arriere', label: 'Façade arrière', duration: 90, warranty: 3 },
  { code: 'connecteur-charge', label: 'Connecteur de charge', duration: 480, warranty: 3 },
  { code: 'camera', label: 'Caméra', duration: 60, warranty: 3 },
  { code: 'diagnostic', label: 'Diagnostic', duration: 15, warranty: 0 },
  { code: 'autre', label: 'Autre', duration: null, warranty: 0 },
] as const;

export interface BootstrapSummary {
  organizationId: string;
  revenueBasis: 'collected';
  vatRegime: 'franchise';
  vatNotice: string;
  activities: Array<{ id: string; code: string; name: string; vatRate: number; siteChannelId: string }>;
  catalogItems: number;
  warrantyPolicies: number;
  created: string[];
}

/**
 * Crée ou complète le profil. Rejouable : chaque écriture est un upsert ou une insertion
 * conditionnelle. Les prix déjà renseignés et les textes personnalisés sont conservés.
 */
export async function bootstrapBusinessProfile(organizationId: string, actorUserId?: string): Promise<BootstrapSummary> {
  const org = (await adminQuery('select id, name from organizations where id=$1', [organizationId])).rows[0];
  if (!org) throw Object.assign(new Error('ORGANIZATION_NOT_FOUND'), { statusCode: 404 });

  const created: string[] = [];

  // Base de chiffre d'affaires : encaissement (Damien). Identité légale si elle est vide.
  await adminQuery(
    `update organizations set
       revenue_basis='collected',
       siren=coalesce(nullif(siren,''),$2),
       siret=coalesce(nullif(siret,''),$3),
       updated_at=now()
     where id=$1`,
    [organizationId, BUSINESS_IDENTITY.siren, BUSINESS_IDENTITY.siret],
  );

  const activities: BootstrapSummary['activities'] = [];
  for (const seed of SITE_ACTIVITIES_SEED) {
    const existing = (await adminQuery('select id from activities where organization_id=$1 and code=$2', [organizationId, seed.code])).rows[0];
    const activity = (await adminQuery(
      `insert into activities(organization_id,code,name,description,urssaf_rate,vat_rate,vat_regime,social_regime,configuration_defined)
       values($1,$2,$3,$4,$5,0,'franchise','micro',true)
       on conflict(organization_id,code) do update set
         name=excluded.name,
         description=excluded.description,
         -- Preserve an explicitly stored rate; migration 135 repairs only the exact legacy seed signature.\n         urssaf_rate=coalesce(activities.urssaf_rate,excluded.urssaf_rate),
         vat_rate=0,
         vat_regime='franchise',
         social_regime=coalesce(nullif(activities.social_regime,''),'micro'),
         updated_at=now()
       returning id,code,name,vat_rate`,
      [organizationId, seed.code, seed.name, seed.description, seed.urssafRate],
    )).rows[0];
    if (!existing) created.push(`activité ${seed.code}`);

    // Ventilation des cotisations : seedée uniquement si l'activité n'a aucune ligne
    // (une saisie existante est conservée, comme dans la migration 132).
    for (const [position, contribution] of seed.contributions.entries()) {
      await adminQuery(
        `insert into activity_contributions(activity_id,name,rate,basis,mandatory,variable,source,position)
         select $1,$2,$3,'ca_ht',true,false,'référentiel micro 2026',$4
          where not exists(select 1 from activity_contributions c where c.activity_id=$1)
         on conflict(activity_id,name) do nothing`,
        [activity.id, contribution.name, contribution.rate, position],
      );
    }

    // Lot 5 (point 6) : le canal est recherché par (organization_id,
    // activity_id), jamais réaffecté par collision de code. L'e-mail du seed
    // n'est écrit qu'à la CRÉATION du canal : un canal existant conserve son
    // contact_email tel quel, y compris NULL (effacement volontaire dans
    // Paramètres) — un ré-amorçage ne réinjecte donc jamais l'adresse seed.
    const existingChannel = (await adminQuery(
      'select id from site_channels where organization_id=$1 and activity_id=$2 order by active desc,updated_at desc limit 1',
      [organizationId, activity.id],
    )).rows[0];
    let channel: any;
    if (existingChannel) {
      channel = (await adminQuery(
        `update site_channels set
           label=$2,
           public_origin=coalesce(nullif(public_origin,''),$3),
           contact_phone=coalesce(nullif(contact_phone,''),$4),
           active=true,
           updated_at=now()
         where id=$1 and organization_id=$5 and activity_id=$6
         returning id`,
        [existingChannel.id, seed.name, seed.origin, BUSINESS_IDENTITY.phone, organizationId, activity.id],
      )).rows[0];
    } else {
      // Création : code du seed, puis variantes suffixées si le code est déjà
      // pris par un canal d'une autre activité (« on conflict do nothing »,
      // jamais de vol ni de réaffectation).
      const suffix = String(activity.id).replace(/-/g, '');
      const candidates = [seed.code, `${seed.code.slice(0, 31)}-${suffix.slice(0, 8)}`, `${seed.code.slice(0, 27)}-${suffix.slice(0, 12)}`];
      for (const code of [...new Set(candidates)]) {
        channel = (await adminQuery(
          `insert into site_channels(organization_id,activity_id,code,label,public_origin,contact_email,contact_phone,active)
           values($1,$2,$3,$4,$5,$6,$7,true)
           on conflict(organization_id,code) do nothing
           returning id`,
          [organizationId, activity.id, code.slice(0, 40), seed.name, seed.origin, seed.email, BUSINESS_IDENTITY.phone],
        )).rows[0];
        if (channel) break;
        const raced = (await adminQuery(
          'select id from site_channels where organization_id=$1 and activity_id=$2 order by active desc,updated_at desc limit 1',
          [organizationId, activity.id],
        )).rows[0];
        if (raced) { channel = raced; break; }
      }
      if (!channel) throw new Error('SITE_CHANNEL_SEED_FAILED');
    }

    activities.push({
      id: String(activity.id),
      code: String(activity.code),
      name: String(activity.name),
      vatRate: Number(activity.vat_rate || 0),
      siteChannelId: String(channel.id),
    });
  }

  // Garanties annoncées : écran 6 mois, batterie 3 mois, autres pièces 3 mois.
  let warrantyPolicies = 0;
  const easyfixit = activities.find(item => item.code === 'easyfixit')!;
  for (const policy of [
    { name: 'Garantie écran', scope: 'Écran', months: 6 },
    { name: 'Garantie batterie', scope: 'Batterie', months: 3 },
    { name: 'Garantie façade et connecteur', scope: 'Façade arrière, connecteur de charge, caméra', months: 3 },
  ]) {
    const exists = (await adminQuery(
      'select 1 from warranty_policies where organization_id=$1 and activity_id=$2 and name=$3 limit 1',
      [organizationId, easyfixit.id, policy.name],
    )).rowCount;
    if (!exists) {
      await adminQuery(
        `insert into warranty_policies(id,organization_id,activity_id,name,scope_type,scope_key,duration_months)
         values(gen_random_uuid(),$1,$2,$3,'activity',$4,$5)`,
        [organizationId, easyfixit.id, policy.name, policy.scope, policy.months],
      );
      warrantyPolicies += 1;
    }
  }

  // Catalogue public. Le prix des réparations reste NULL : « sur devis », jamais 0 €.
  let catalogItems = 0;
  for (const repair of REPAIR_SEED) {
    await adminQuery(
      `insert into site_catalog_items(organization_id,activity_id,kind,code,label,duration_minutes,warranty_months,active,sort_order)
       values($1,$2,'repair',$3,$4,$5,$6,true,$7)
       on conflict(organization_id,activity_id,kind,code) do update set
         label=excluded.label,
         duration_minutes=excluded.duration_minutes,
         warranty_months=excluded.warranty_months,
         active=true,
         updated_at=now()`,
      [organizationId, easyfixit.id, repair.code, repair.label, repair.duration, repair.warranty, catalogItems],
    );
    catalogItems += 1;
  }

  const easyweb = activities.find(item => item.code === 'easyweb')!;
  // Tarif public connu et décidé : 90 € la page. Un prix déjà saisi n'est pas écrasé.
  await adminQuery(
    `insert into site_catalog_items(organization_id,activity_id,kind,code,label,public_price_ttc_cents,duration_minutes,warranty_months,active,sort_order)
     values($1,$2,'repair','page','Page de site vitrine',9000,0,0,true,0)
     on conflict(organization_id,activity_id,kind,code) do update set
       label=excluded.label,
       active=true,
       updated_at=now()`,
    [organizationId, easyweb.id],
  );
  catalogItems += 1;

  return {
    organizationId,
    revenueBasis: 'collected',
    vatRegime: 'franchise',
    vatNotice: VAT_FRANCHISE_NOTICE,
    activities,
    catalogItems,
    warrantyPolicies,
    created,
  };
}
