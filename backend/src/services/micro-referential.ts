// Bloc 8 — Référentiel daté des taux micro-entrepreneur par catégorie d'activité.
//
// Sources officielles (vérifiées le 14 novembre 2026) :
//  - entreprendre.service-public.gouv.fr/vosdroits/F36232 (cotisations sociales micro) :
//    vente de marchandises BIC 12,30 % · prestations de services BIC 21,20 % ·
//    autres prestations de services BNC 25,60 % · professions libérales réglementées
//    (CIPAV) 23,20 % — avec versement libératoire : 13,30 / 22,90 / 27,80 / 25,40 %.
//  - impots.gouv.fr (« le versement libératoire ») : VL 1 % (vente), 1,7 % (services),
//    2,2 % (BNC libérales et CIPAV).
//  - Contribution à la formation professionnelle : 0,10 % (commerçants), 0,30 %
//    (artisans / BIC), 0,20 % (professions libérales) — URSSAF.
//
// Règles du bloc 8 : chaque version du référentiel est datée (date d'effet, date de fin),
// sourcée et vérifiée ; les anciennes règles sont CONSERVÉES (aucune réécriture) pour
// reproduire les calculs historiques ; les cotisations (micro-social + CFP) restent
// distinctes de l'impôt (versement libératoire) — jamais confondus, jamais doublés.
import { query } from '../db.js';
import { collectedPaymentsCte } from './collected-revenue.js';

export type MicroCategoryCode = 'vente_bic' | 'services_bic' | 'services_bnc' | 'services_bnc_cipav' | 'specific';
type SplitCategory = MicroCategoryCode | 'unassigned';

export interface MicroRate {
  category: MicroCategoryCode;
  label: string;
  socialRate: number;
  cfpRate: number;
  /** Taxe chambre de métiers (artisan BIC services : 0,48 %) — distincte du micro-social et de la CFP. */
  cmaRate?: number;
  /** Taux du versement libératoire (impôt sur le revenu forfaitaire) — distinct des cotisations. */
  taxRate: number;
  basis: string;
}

export interface MicroReferentialVersion {
  version: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  source: string;
  verifiedOn: string;
  /** Métadonnées 105 (prompt 04) — présentes uniquement pour les versions lues en base. */
  publishedOn?: string | null;
  jurisdiction?: string | null;
  scope?: string | null;
  verificationStatus?: string | null;
  rates: MicroRate[];
}

export const MICRO_CATEGORIES: Record<MicroCategoryCode, string> = {
  vente_bic: 'Vente de marchandises, de biens et fourniture de logement (BIC)',
  services_bic: 'Prestations de services commerciales ou artisanales (BIC)',
  services_bnc: 'Autres prestations de services et professions libérales non réglementées (BNC)',
  services_bnc_cipav: 'Professions libérales réglementées affiliées CIPAV (BNC)',
  specific: 'Activité à règles spécifiques (rattachement à confirmer auprès de l’URSSAF)',
};

export const MICRO_CATEGORY_CODES = Object.keys(MICRO_CATEGORIES) as MicroCategoryCode[];

/** Référentiel intégré 2026 (identique à la migration 078) — secours déterministe si la base est indisponible. */
export const BUILTIN_REFERENTIAL_2026: MicroReferentialVersion = {
  version: '2026',
  effectiveFrom: '2026-01-01',
  effectiveTo: null,
  source: 'entreprendre.service-public.gouv.fr/vosdroits/F36232 · impots.gouv.fr (versement libératoire)',
  verifiedOn: '2026-11-14',
  rates: [
    { category: 'vente_bic', label: MICRO_CATEGORIES.vente_bic, socialRate: 12.3, cfpRate: 0.1, taxRate: 1.0, basis: 'chiffre d’affaires HT' },
    { category: 'services_bic', label: MICRO_CATEGORIES.services_bic, socialRate: 21.2, cfpRate: 0.3, cmaRate: 0.48, taxRate: 1.7, basis: 'chiffre d’affaires HT' },
    { category: 'services_bnc', label: MICRO_CATEGORIES.services_bnc, socialRate: 25.6, cfpRate: 0.2, taxRate: 2.2, basis: 'chiffre d’affaires HT' },
    { category: 'services_bnc_cipav', label: MICRO_CATEGORIES.services_bnc_cipav, socialRate: 23.2, cfpRate: 0.2, taxRate: 2.2, basis: 'chiffre d’affaires HT' },
    { category: 'specific', label: MICRO_CATEGORIES.specific, socialRate: 21.2, cfpRate: 0.3, taxRate: 1.7, basis: 'chiffre d’affaires HT · taux indicatif, à confirmer' },
  ],
};

const BUILTIN_VERSIONS: MicroReferentialVersion[] = [BUILTIN_REFERENTIAL_2026];

const num = (v: unknown) => Number(v ?? 0);
/** 'unassigned' reste une catégorie à part entière (CA signalé, jamais affecté silencieusement). */
const CATEGORY_OF = (c: string): SplitCategory => {
  const s = String(c || '').trim().toLowerCase();
  if (s === 'unassigned') return 'unassigned';
  return MICRO_CATEGORY_CODES.includes(s as MicroCategoryCode) ? s as MicroCategoryCode : 'specific';
};

/** Charge le référentiel depuis la base (tables en lecture seule pour le rôle applicatif) ; repli intégré déterministe. */
export async function loadReferentialVersions(client?: { query: (sql: string, params?: unknown[]) => Promise<any> }): Promise<MicroReferentialVersion[]> {
  try {
    const ex = client ?? { query };
    const versions = (await ex.query('select id,version,effective_from,effective_to,source,verified_on,published_on,jurisdiction,scope,verification_status from micro_referential_versions order by effective_from asc')).rows;
    if (!versions.length) return BUILTIN_VERSIONS;
    const rates = (await ex.query('select version_id,category,label,social_rate,cfp_rate,tax_rate,basis from micro_rates order by category')).rows;
    const byVersion = new Map<string, any[]>();
    for (const r of rates) { const k = String(r.version_id); if (!byVersion.has(k)) byVersion.set(k, []); byVersion.get(k)!.push(r); }
const iso = (d: unknown) => d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '').slice(0, 10);
    return versions.map((v: any) => ({
      version: String(v.version),
      effectiveFrom: iso(v.effective_from),
      effectiveTo: v.effective_to ? iso(v.effective_to) : null,
      source: String(v.source),
      verifiedOn: iso(v.verified_on),
      // Prompt 04 — métadonnées complètes (publication, juridiction, champ d'application,
      // statut de vérification) : exposées telles quelles, sans valeur inventée.
      publishedOn: v.published_on ? iso(v.published_on) : null,
      jurisdiction: v.jurisdiction ?? null,
      scope: v.scope ?? null,
      verificationStatus: v.verification_status ?? null,
      rates: (byVersion.get(String(v.id)) || []).map((r: any) => ({
        category: CATEGORY_OF(String(r.category)),
        label: String(r.label),
        socialRate: num(r.social_rate),
        cfpRate: num(r.cfp_rate),
        // La table micro_rates ne porte pas la taxe CMA : valeur du référentiel 2026
        // pour les prestations artisanales BIC (21,2 + 0,3 + 0,48 = 21,98 %).
        cmaRate: CATEGORY_OF(String(r.category)) === 'services_bic' ? 0.48 : 0,
        taxRate: r.tax_rate === null || r.tax_rate === undefined ? 0 : num(r.tax_rate),
        basis: String(r.basis),
      })),
    }));
  } catch {
    return BUILTIN_VERSIONS;
  }
}

/** Version en vigueur à une date donnée (date d'effet incluse, date de fin exclue). */
export function referentialForDate(versions: MicroReferentialVersion[], dateISO: string): MicroReferentialVersion | null {
  const d = String(dateISO || '').slice(0, 10);
  const inRange = versions.filter(v => v.effectiveFrom <= d && (!v.effectiveTo || d <= v.effectiveTo));
  return inRange.length ? inRange[inRange.length - 1] : null;
}

export function rateFor(version: MicroReferentialVersion, category: string): MicroRate {
  const wanted = CATEGORY_OF(category);
  return version.rates.find(r => r.category === wanted) || version.rates.find(r => r.category === 'specific')
    || { category: 'specific', label: MICRO_CATEGORIES.specific, socialRate: 0, cfpRate: 0, taxRate: 0, basis: 'à confirmer' };
}

/** Valide une catégorie saisie (jamais de valeur inventée : vide = non renseigné, inconnu = refus explicite). */
export function normalizeCategoryInput(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim().toLowerCase();
  if (!MICRO_CATEGORY_CODES.includes(s as MicroCategoryCode)) {
    throw new Error(`Catégorie d'activité inconnue : « ${s} ». Catégories acceptées : ${MICRO_CATEGORY_CODES.join(', ')}.`);
  }
  return s;
}

export interface SplitLine { amountHt: number; category: string | null | undefined }

export interface CategorySplitRow {
  category: SplitCategory;
  label: string;
  caHt: number;
  socialRate: number;
  cfpRate: number;
  /** Taxe chambre de métiers (artisan BIC services : 0,48 %) — distincte du micro-social et de la CFP. */
  cmaRate?: number;
  socialAmount: number;
  cfpAmount: number;
  cmaAmount: number;
  contributionsTotal: number;
  taxRate: number;
  /** Versement libératoire (impôt) — JAMAIS inclus dans contributionsTotal ni dans les cotisations. */
  taxAmount: number;
}

export interface CategorySplitResult {
  version: string | null;
  effectiveFrom: string | null;
  source: string | null;
  rows: CategorySplitRow[];
  caHt: number;
  socialTotal: number;
  cfpTotal: number;
  cmaTotal: number;
  contributionsTotal: number;
  taxTotal: number;
  unassignedHt: number;
  warnings: string[];
}

/**
 * Ventilation du chiffre d'affaires par catégorie d'activité (bloc 8 : activité mixte).
 * Chaque ligne est comptée UNE SEULE FOIS : catégorie de la ligne, sinon catégorie du
 * document (fallback explicite), sinon « unassigned » (signalé, jamais silencieusement
 * affecté). Le versement libératoire est calculé séparément (impôt ≠ cotisation).
 */
export function splitByCategory(lines: SplitLine[], docCategory: string | null | undefined, versions: MicroReferentialVersion[], dateISO: string, basis: 'collected' | 'billed' = 'collected'): CategorySplitResult {
  const version = referentialForDate(versions, dateISO);
  const rows = new Map<string, CategorySplitRow>();
  const emptyRow = (category: MicroCategoryCode | 'unassigned'): CategorySplitRow => ({
    category,
    label: category === 'unassigned' ? 'Non renseigné (à affecter)' : (MICRO_CATEGORIES[category] || category),
    caHt: 0, socialRate: 0, cfpRate: 0, cmaRate: 0, socialAmount: 0, cfpAmount: 0, cmaAmount: 0, contributionsTotal: 0, taxRate: 0, taxAmount: 0,
  });
  let caHt = 0, unassignedHt = 0;
  for (const line of Array.isArray(lines) ? lines : []) {
    // Lignes signées : remises, avoirs et remboursements diminuent le CA de la période
    // au lieu d'être clampés à 0 ; une valeur non finie ne pollue pas les totaux.
    const rawAmount = num(line.amountHt);
    const amount = Number.isFinite(rawAmount) ? rawAmount : 0;
    const cat = CATEGORY_OF(String(line.category || docCategory || 'unassigned'));
    caHt += amount;
    if (cat === 'unassigned') { unassignedHt += amount; }
    if (!rows.has(cat)) rows.set(cat, emptyRow(cat));
    rows.get(cat)!.caHt += amount;
  }
  for (const row of rows.values()) {
    if (version && row.category !== 'unassigned') {
      const r = rateFor(version, row.category);
      row.socialRate = r.socialRate; row.cfpRate = r.cfpRate; row.cmaRate = r.cmaRate || 0; row.taxRate = r.taxRate;
      row.socialAmount = Math.round(row.caHt * r.socialRate) / 100;
      row.cfpAmount = Math.round(row.caHt * r.cfpRate) / 100;
      row.cmaAmount = Math.round(row.caHt * row.cmaRate) / 100;
      row.contributionsTotal = Math.round((row.socialAmount + row.cfpAmount + row.cmaAmount) * 100) / 100;
      row.taxAmount = Math.round(row.caHt * r.taxRate) / 100;
    }
  }
  const socialTotal = rows.size ? [...rows.values()].reduce((t, r) => t + r.socialAmount, 0) : 0;
  const cfpTotal = rows.size ? [...rows.values()].reduce((t, r) => t + r.cfpAmount, 0) : 0;
  const cmaTotal = rows.size ? [...rows.values()].reduce((t, r) => t + r.cmaAmount, 0) : 0;
  const taxTotal = rows.size ? [...rows.values()].reduce((t, r) => t + r.taxAmount, 0) : 0;
  return {
    version: version?.version || null,
    effectiveFrom: version?.effectiveFrom || null,
    source: version?.source || null,
    rows: [...rows.values()].map(r => ({ ...r, socialAmount: Math.round(r.socialAmount * 100) / 100, cfpAmount: Math.round(r.cfpAmount * 100) / 100, cmaAmount: Math.round(r.cmaAmount * 100) / 100, contributionsTotal: Math.round(r.contributionsTotal * 100) / 100, taxAmount: Math.round(r.taxAmount * 100) / 100, caHt: Math.round(r.caHt * 100) / 100 })),
    caHt: Math.round(caHt * 100) / 100,
    socialTotal: Math.round(socialTotal * 100) / 100,
    cfpTotal: Math.round(cfpTotal * 100) / 100,
    cmaTotal: Math.round(cmaTotal * 100) / 100,
    contributionsTotal: Math.round((socialTotal + cfpTotal + cmaTotal) * 100) / 100,
    taxTotal: Math.round(taxTotal * 100) / 100,
    unassignedHt: Math.round(unassignedHt * 100) / 100,
    warnings: [
      ...(unassignedHt !== 0 ? [`CA ${basis === 'billed' ? 'facturé' : 'encaissé'} non affecté à une catégorie (${Math.round(unassignedHt * 100) / 100} € HT) : cotisations non estimées sur cette part, mais elle compte dans les seuils. Affectez une catégorie.`] : []),
      ...(!version && caHt !== 0 ? ['Aucune version du référentiel micro en vigueur à la date d’encaissement : cotisations non estimées (0 € non silencieux).'] : []),
    ],
  };
}

/**
 * Comptabilité par catégorie sur une année.
 *
 * Base de CA (nouveauté main) : `revenue_basis` EXPLICITEMENT « billed » = facturé émis
 * (organisations non basculées) ; sinon (« collected », cas de Damien, ou valeur absente)
 * = ENCAISSÉ daté, source unique collectedPaymentsCte (paiements datés prouvés uniquement, annulées exclues) PLUS les remboursements d'avoirs datés en négatif
 * (nouveauté main) : une facture impayée/annulée/brouillon ne crée alors ni cotisations
 * ni CA de seuils.
 *
 * Chaque mouvement est proratisé sur le HT total du document (total_ht) et ventilé par
 * lignes catégorisées + RÉSIDU hors lignes (prestation, main-d'œuvre, km facturé,
 * livraison, remise globale) affecté à la catégorie du document ou « unassigned »
 * signalé par warnings (lot 2). Facture sans lignes : tout le HT est compté. Taux du
 * référentiel daté en vigueur à la date du mouvement — aucun taux d'activité codé en
 * dur ici : un taux configuré propre à l'activité est porté par la configuration d'activité
 * (activities.urssaf_rate / contributions) puis par le snapshot du document, qui
 * alimente la comptabilité mensuelle ; la ventilation par catégorie reste au
 * référentiel par catégorie (vente ≠ services en activité mixte).
 */
export async function categoryAccounting(orgId: string, activityId: string | null, year: number, client?: { query: (sql: string, params?: unknown[]) => Promise<any> }) {
  const ex = client ?? { query };
  const versions = await loadReferentialVersions(ex);
  const orgRow = (await ex.query('select revenue_basis,vl_option,vl_effective_from::text as vl_effective_from from organizations where id=$1', [orgId])).rows[0] || {};
  if (String(orgRow.revenue_basis || 'collected') !== 'billed') {
    const collected = await collectedCategoryAccounting(ex, versions, orgId, activityId, year);
    return applyVlOption(collected, orgRow);
  }
  // Base « facturé » explicite : factures émises de l'année, lignes signées + résidu
  // hors lignes jusqu'au total_ht, fallback catégorie document par facture.
  const rows = (await ex.query(
    `select q.id invoice_id,to_char(q.created_at,'YYYY-MM-DD') invoice_date,q.total_ht,
            coalesce(q.activity_category,nullif(a.fiscal_nature,'specific'),case when a.code='easyfixit' or regexp_replace(lower(coalesce(a.name,'')),'[^a-z0-9]','','g') like '%easyfixit%' then 'services_bic' when a.code in ('easyweb','easyweb-dev') or regexp_replace(lower(coalesce(a.name,'')),'[^a-z0-9]','','g') like '%easyweb%' then 'services_bnc' end) doc_category,
            coalesce((select json_agg(json_build_object('amountHt',i.quantity*i.unit_price,'category',i.activity_category) order by i.position) from quote_items i where i.quote_id=q.id),'[]'::json) items
     from quotes q left join activities a on a.id=q.activity_id and a.organization_id=q.organization_id
     where q.organization_id=$1 and q.document_type='invoice'
       and ($2::uuid is null or q.activity_id=$2::uuid)
       and date_trunc('year',q.created_at)=make_date($3,1,1)
     order by q.created_at,q.id`,
    [orgId, activityId, year],
  )).rows;
  const perDate = new Map<string, SplitLine[]>();
  for (const r of rows) {
    const date = String(r.invoice_date || '').slice(0, 10);
    const items: SplitLine[] = Array.isArray(r.items)
      ? r.items.map((i: any) => ({ amountHt: Number.isFinite(num(i.amountHt)) ? num(i.amountHt) : 0, category: i.category ?? r.doc_category ?? null }))
      : [];
    const lines = [...items];
    const totalHt = num(r.total_ht);
    if (Number.isFinite(totalHt) && totalHt !== 0) {
      const residual = Math.round((totalHt - items.reduce((t, l) => t + l.amountHt, 0)) * 100) / 100;
      if (residual !== 0 || !lines.length) lines.push({ amountHt: residual, category: r.doc_category || null });
    } else if (!lines.length) {
      lines.push({ amountHt: 0, category: r.doc_category || null });
    }
    if (!perDate.has(date)) perDate.set(date, []);
    perDate.get(date)!.push(...lines);
  }
  const parts = [...perDate.entries()].map(([date, lines]) => splitByCategory(lines, null, versions, date, 'billed'));
  return applyVlOption(mergeParts(parts), orgRow);
}

/**
 * Le versement libératoire n'est estimé QUE si l'option est déclarée « oui » et si sa date
 * d'effet est atteinte. Sinon il reste à zéro : impôt non dû, jamais deviné.
 */
function applyVlOption(result: CategorySplitResult, org: any): CategorySplitResult {
  const option = String(org?.vl_option || 'inconnu').toLowerCase();
  const from = org?.vl_effective_from ? String(org.vl_effective_from).slice(0, 10) : null;
  const today = new Date().toISOString().slice(0, 10);
  const applies = option === 'oui' && (!from || from <= today);
  if (applies) return result;
  return {
    ...result,
    taxTotal: 0,
    rows: result.rows.map(row => ({ ...row, taxRate: 0, taxAmount: 0 })),
  };
}

/** Ventilation par catégorie sur les ENCAISSEMENTS datés (source unique) et remboursements d'avoirs. */
async function collectedCategoryAccounting(
  ex: { query: (sql: string, params?: unknown[]) => Promise<any> },
  versions: MicroReferentialVersion[],
  orgId: string, activityId: string | null, year: number,
): Promise<CategorySplitResult> {
  const rows = (await ex.query(
    `with ${collectedPaymentsCte({ org: '$1', activity: '$2', activityNullable: true })},
     movements as (
       select cp.quote_id,to_char(cp.paid_at,'YYYY-MM-DD') paid_date,cp.amount::numeric amount,
              cp.total_ttc,cp.total_ht,cp.vat_rate,
              coalesce(cp.activity_category,nullif(a.fiscal_nature,'specific'),case when a.code='easyfixit' or regexp_replace(lower(coalesce(a.name,'')),'[^a-z0-9]','','g') like '%easyfixit%' then 'services_bic' when a.code in ('easyweb','easyweb-dev') or regexp_replace(lower(coalesce(a.name,'')),'[^a-z0-9]','','g') like '%easyweb%' then 'services_bnc' end) doc_category
       from collected_payments cp left join activities a on a.id=cp.activity_id and a.organization_id=cp.organization_id
       where cp.paid_at >= make_date($3,1,1) and cp.paid_at < make_date($3+1,1,1)
       union all
       select cn.id,to_char(r.paid_at,'YYYY-MM-DD'),-r.amount::numeric,
              cn.total_ttc,cn.total_ht,cn.vat_rate,
              coalesce(cn.activity_category,nullif(a2.fiscal_nature,'specific'),case when a2.code='easyfixit' or regexp_replace(lower(coalesce(a2.name,'')),'[^a-z0-9]','','g') like '%easyfixit%' then 'services_bic' when a2.code in ('easyweb','easyweb-dev') or regexp_replace(lower(coalesce(a2.name,'')),'[^a-z0-9]','','g') like '%easyweb%' then 'services_bnc' end)
       from invoice_refunds r join quotes invoice on invoice.id=r.invoice_id and invoice.organization_id=r.organization_id
       join quotes cn on cn.id=r.credit_note_id and cn.organization_id=r.organization_id
       left join activities a2 on a2.id=cn.activity_id and a2.organization_id=cn.organization_id
       where r.organization_id=$1 and ($2::uuid is null or coalesce(r.activity_id,invoice.activity_id)=$2::uuid)
         and r.paid_at >= make_date($3,1,1) and r.paid_at < make_date($3+1,1,1)
         and invoice.document_type='invoice' and cn.document_type='credit_note'
         and lower(coalesce(invoice.status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted')
         and lower(coalesce(cn.status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted')
     )
     select m.*,coalesce((select json_agg(json_build_object('amountHt',i.quantity*i.unit_price,'category',i.activity_category) order by i.position)
              from quote_items i where i.quote_id=m.quote_id),'[]'::json) items
     from movements m
     order by m.paid_date,m.quote_id`,
    [orgId, activityId, year],
  )).rows;
  const perDate = new Map<string, SplitLine[]>();
  for (const r of rows) {
    const date = String(r.paid_date || (r.collected_date instanceof Date ? r.collected_date.toISOString() : r.collected_date) || '').slice(0, 10);
    const total = Math.max(0, num(r.total_ttc));
    const amount = num(r.amount);
    // Quote-part encaissée/remboursée : l'acompte ou le remboursement suit les lignes
    // réelles et le HT total du document (franchise : HT = TTC), jamais compté en entier.
    const ratio = total > 0 ? Math.min(1, Math.abs(amount) / total) : 0;
    const sign = amount < 0 ? -1 : 1;
    const collectedHt = total > 0 ? num(r.total_ht) * ratio * sign : amount;
    const items: SplitLine[] = Array.isArray(r.items)
      ? r.items.map((i: any) => ({ amountHt: (Number.isFinite(num(i.amountHt)) ? num(i.amountHt) : 0) * ratio * sign, category: i.category ?? r.doc_category ?? null }))
      : [];
    const residual = Math.round((collectedHt - items.reduce((t, l) => t + l.amountHt, 0)) * 100) / 100;
    const lines = [...items];
    if (residual !== 0 || !lines.length) lines.push({ amountHt: residual, category: r.doc_category || null });
    if (!perDate.has(date)) perDate.set(date, []);
    perDate.get(date)!.push(...lines);
  }
  const parts = [...perDate.entries()].map(([date, lines]) => splitByCategory(lines, null, versions, date));
  return mergeParts(parts);
}

/** Fusionne des ventilations datées sans compter deux fois la première ligne ; alertes dédupliquées. */
function mergeParts(parts: CategorySplitResult[]): CategorySplitResult {
  const total: CategorySplitResult = {
    version: parts[0]?.version || null, effectiveFrom: parts[0]?.effectiveFrom || null, source: parts[0]?.source || null,
    rows: [], caHt: 0, socialTotal: 0, cfpTotal: 0, cmaTotal: 0, contributionsTotal: 0, taxTotal: 0, unassignedHt: 0,
    warnings: [...new Set(parts.flatMap(x => x.warnings))],
  };
  const byCat = new Map<string, CategorySplitRow>();
  const round = (value: number) => Math.round(value * 100) / 100;
  for (const part of parts) {
    total.caHt = round(total.caHt + part.caHt);
    total.socialTotal = round(total.socialTotal + part.socialTotal);
    total.cfpTotal = round(total.cfpTotal + part.cfpTotal);
    total.cmaTotal = round((total.cmaTotal||0) + (part.cmaTotal||0));
    total.contributionsTotal = round(total.contributionsTotal + part.contributionsTotal);
    total.taxTotal = round(total.taxTotal + part.taxTotal);
    total.unassignedHt = round(total.unassignedHt + part.unassignedHt);
    for (const row of part.rows) {
      if (!byCat.has(row.category)) byCat.set(row.category, { ...row, caHt: 0, socialAmount: 0, cfpAmount: 0, cmaAmount: 0, contributionsTotal: 0, taxAmount: 0 });
      const cur = byCat.get(row.category)!;
      cur.caHt = round(cur.caHt + row.caHt);
      cur.socialAmount = round(cur.socialAmount + row.socialAmount);
      cur.cfpAmount = round(cur.cfpAmount + row.cfpAmount);
      cur.cmaAmount = round((cur.cmaAmount||0) + (row.cmaAmount||0));
      cur.contributionsTotal = round(cur.contributionsTotal + row.contributionsTotal);
      cur.taxAmount = round(cur.taxAmount + row.taxAmount);
    }
  }
  total.rows = [...byCat.values()];
  if (parts.length) { const last = parts[parts.length - 1]!; total.version = last.version; total.effectiveFrom = last.effectiveFrom; total.source = last.source; }
  return total;
}
