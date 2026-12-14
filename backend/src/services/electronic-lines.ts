// Lot 3 P0 — lignes de VENTE de la facture électronique.
//
// Règle absolue : un prix d'achat (part_cost, unit_cost, shipping_cost) ne figure
// JAMAIS sur un document client, une e-facture ou un export. Les lignes sont donc
// reconstruites uniquement depuis les prix de vente stockés (quote_items.unit_price,
// HT), la main-d'œuvre vendue et le kilométrage facturé au client. Le solde éventuel
// jusqu'au total HT est la prestation principale (libellé d'intervention), jamais un
// coût interne. Si les lignes de vente dépassent le total HT (remise), l'écart devient
// une remise documentaire explicite (BG-20 / AllowanceCharge), pas une ligne négative
// ni un refus d'émission.
import type { EinvoiceLine } from './electronic-invoice-ubl.js';

const CENT = (value: unknown) => Math.round((Number(value ?? 0) + Number.EPSILON) * 100);
const euros = (cents: number) => cents / 100;

export type ElectronicSaleItem = {
  label?: unknown;
  quantity?: unknown;
  unit_price?: unknown;
  unitPrice?: unknown;
  kind?: unknown;
};

export type ElectronicLinesResult = {
  lines: EinvoiceLine[];
  /** Remise documentaire HT (BG-20) quand Σ lignes > total HT, sinon 0. */
  allowanceAmount: number;
};

export function buildElectronicSaleLines(row: any, items: ElectronicSaleItem[] = []): ElectronicLinesResult {
  const total = CENT(row?.total_ht);
  const lines: EinvoiceLine[] = [];
  let sum = 0;
  for (const item of items || []) {
    const label = String(item?.label || '').trim();
    const quantity = Number(item?.quantity ?? 1);
    const unitPriceCents = CENT(item?.unit_price ?? item?.unitPrice);
    if (!label || !Number.isFinite(quantity) || quantity <= 0 || unitPriceCents <= 0) continue;
    const net = Math.round(quantity * unitPriceCents);
    if (net <= 0) continue;
    lines.push({ label, quantity, unitPrice: euros(unitPriceCents), net: euros(net) });
    sum += net;
  }
  const mileage = String(row?.mileage_mode || 'margin') === 'client_price' ? Math.max(0, CENT(row?.mileage_total)) : 0;
  if (mileage > 0) {
    lines.push({ label: 'Frais kilométriques', quantity: 1, unitPrice: euros(mileage), net: euros(mileage) });
    sum += mileage;
  }
  // Main-d'œuvre VENDUE explicitement saisie : seulement si elle n'est pas déjà
  // représentée par une ligne de vente (évite le double comptage quand le solde
  // ci-dessous la porte déjà via le libellé d'intervention).
  const labor = Math.max(0, CENT(row?.labor_selling_ht));
  const residualBeforeLabor = total - sum;
  if (labor > 0 && residualBeforeLabor >= labor) {
    lines.push({ label: 'Main-d’œuvre', quantity: 1, unitPrice: euros(labor), net: euros(labor) });
    sum += labor;
  }
  const residual = total - sum;
  let allowanceAmount = 0;
  if (residual > 0) {
    const label = String(row?.intervention || '').trim() || 'Prestation principale';
    lines.push({ label, quantity: 1, unitPrice: euros(residual), net: euros(residual) });
    sum += residual;
  } else if (residual < 0) {
    allowanceAmount = euros(-residual);
  }
  if (!lines.length || total <= 0) {
    const error = new Error('La facture est vide (total HT nul) : émission électronique refusée.') as Error & { code?: string };
    error.code = 'EINVOICE_EMPTY_TOTALS';
    throw error;
  }
  return { lines, allowanceAmount };
}
