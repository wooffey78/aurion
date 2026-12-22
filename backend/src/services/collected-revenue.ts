// Lot 2 (14/12/2026) — SOURCE UNIQUE de l'encaissé (comptabilité de trésorerie micro).
//
// Avant : trois définitions coexistaient. monthlyAccounting croisait paiements détaillés
// et factures payées sans ligne, tandis que le PDF comptable, le livre des recettes/FEC
// et le rapport mensuel ne lisaient que invoice_payments (facture payée sans ligne = 0 €
// là, plein montant ici). Tous les agrégats d'encaissement doivent désormais passer par
// collectedPaymentsCte() : paiements détaillés ∪ factures paid/partially_paid SANS ligne
// (montant amount_paid, date paid_at puis updated_at/created_at), factures uniquement,
// annulées/void/deleted exclues. Une facture avec lignes n'est jamais comptée deux fois.

export const CANCELLED_SQL = `'canceled','cancelled','annulé','annule','void','deleted'`;

export interface CollectedCteOptions {
  /** Paramètre SQL de l'organisation, ex. '$1'. */
  org: string;
  /** Paramètre SQL de l'activité, ex. '$2' ; null = toutes activités. */
  activity?: string | null;
  /** true si le paramètre activité peut valoir NULL (toutes activités alors). */
  activityNullable?: boolean;
}

const QUOTE_COLS = `q.id quote_id,q.organization_id,q.activity_id,q.number invoice_number,q.client_id,
  q.status,q.payment_status,q.amount_paid,q.created_at quote_created_at,
  q.total_ttc,q.total_ht,q.total_tva,q.vat_rate,q.part_cost,q.shipping_cost,
  q.mileage_total,q.mileage_mode,q.mileage_internal_rate,q.mileage_km,q.mileage_client_rate,q.mileage_rate,
  q.labor_internal_cost_ht,q.purchase_vat_mode,q.purchase_vat_rate,q.contribution_snapshot,q.urssaf_rate,
  q.activity_category,q.coefficient_basis,q.coefficient_unit,q.coefficient_value,q.part_coefficient_percent`;

/** CTE `collected_payments` : une ligne par encaissement daté (source unique). */
export function collectedPaymentsCte(opts: CollectedCteOptions): string {
  const act = opts.activity
    ? (opts.activityNullable
      ? `and (${opts.activity}::uuid is null or q.activity_id=${opts.activity}::uuid)`
      : `and q.activity_id=${opts.activity}`)
    : '';
  const where = `q.organization_id=${opts.org} ${act} and q.document_type='invoice'
       and lower(coalesce(q.status,'')) not in (${CANCELLED_SQL})`;
  return `collected_payments as (
     select p.id payment_id,p.amount,p.paid_at,p.payment_method,${QUOTE_COLS}
     from invoice_payments p join quotes q on q.id=p.quote_id
     where ${where}
     union all
     select null::uuid payment_id,q.amount_paid amount,
            coalesce(q.paid_at,q.updated_at,q.created_at) paid_at,
            'enregistré sans détail' payment_method,${QUOTE_COLS}
     from quotes q
     where ${where}
       and q.payment_status in ('paid','partially_paid') and coalesce(q.amount_paid,0)>0
       and not exists(select 1 from invoice_payments p2 where p2.quote_id=q.id)
   )`;
}

/** Coût km INTERNE (jamais facturé) : km × taux interne dès qu'il est renseigné, quel que
 * soit le mode. En mode margin sans taux interne, mileage_total EST le coût interne.
 * En mode client_price, mileage_total est le montant FACTURÉ : ne jamais le prendre
 * comme coût (avant, le coût km disparaissait en compta/trésorerie/forecast client). */
export function internalMileageCost(doc: {
  mileage_mode?: unknown; mileage_km?: unknown; mileage_internal_rate?: unknown; mileage_total?: unknown;
}): number {
  const km = Math.max(0, Number(doc?.mileage_km || 0));
  const rate = Math.max(0, Number(doc?.mileage_internal_rate || 0));
  if (rate > 0) return Math.round(km * rate * 100) / 100;
  return String(doc?.mileage_mode || 'margin') === 'margin' ? Math.max(0, Number(doc?.mileage_total || 0)) : 0;
}

export interface PurchaseVatTreatment {
  rate: number | null;
  /** TVA d'achat = charge définitive (franchise en base : jamais déductible). */
  definitive: number;
  /** TVA d'achat déductible (assujetti uniquement). */
  deductible: number;
  /** Alerte si le taux d'achat est inconnu alors qu'il pèse sur les coûts. */
  warning: string | null;
}

/**
 * TVA d'achat selon le régime de vente du document.
 * - Franchise (taux de vente 0, art. L. 233-3 du CIBS) : la TVA fournisseur est un coût définitif,
 *   inclus dans les coûts ; elle n'est JAMAIS « déductible ». Avant, purchase_vat_rate
 *   absent retombait sur vat_rate=0 et la TVA d'achat disparaissait des coûts.
 * - Taux d'achat inconnu en franchise : montant 0 mais ALERTE explicite (pas de zéro
 *   silencieux, pas de taux inventé : renseigner le taux fournisseur, ex. 20 % Utopya).
 * - purchase_vat_mode='exempt' : fournisseur exonéré, aucune TVA d'achat.
 * - Assujetti : déductible au taux d'achat (repli taux de vente).
 */
export function purchaseVatTreatment(input: {
  vatRate?: unknown; purchaseVatMode?: unknown; purchaseVatRate?: unknown;
  partCost?: unknown; shippingCost?: unknown;
}): PurchaseVatTreatment {
  const base = Math.max(0, Number(input.partCost || 0)) + Math.max(0, Number(input.shippingCost || 0));
  if (String(input.purchaseVatMode || 'auto') === 'exempt') {
    return { rate: 0, definitive: 0, deductible: 0, warning: null };
  }
  const vatRate = Number(input.vatRate || 0);
  const rawRate = input.purchaseVatRate;
  const known = rawRate !== null && rawRate !== undefined && rawRate !== '' && Number.isFinite(Number(rawRate));
  if (vatRate === 0) {
    if (!known) {
      return {
        rate: null, definitive: 0, deductible: 0,
        warning: base > 0
          ? 'TVA d’achat non renseignée en franchise en base (art. L. 233-3 du CIBS) : elle est une charge définitive et manque aux coûts. Renseignez le taux fournisseur (ex. 20 %).'
          : null,
      };
    }
    const rate = Math.max(0, Number(rawRate));
    return { rate, definitive: Math.round(base * rate) / 100, deductible: 0, warning: null };
  }
  const rate = known ? Math.max(0, Number(rawRate)) : vatRate;
  return { rate, definitive: 0, deductible: Math.round(base * rate) / 100, warning: null };
}

/** Cotisations à 0 alors qu'il y a de l'encaissé : jamais silencieux. */
export function socialZeroWarning(revenueHt: number, social: number): string | null {
  return revenueHt > 0 && !(social > 0)
    ? 'Cotisations estimées à 0 € malgré des encaissements : aucun taux de cotisations (snapshot ou taux URSSAF) n’est enregistré sur ces documents. Vérifiez le taux configuré (artisan BIC) avant toute déclaration.'
    : null;
}
