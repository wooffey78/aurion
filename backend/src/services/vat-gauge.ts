// Jauge franchise en base de TVA 2027 (spécification Damien, 30 décembre 2026).
// Seuils services 37 500 € (année précédente) / 41 250 € (année en cours) et
// toutes opérations 85 000 € / 93 500 € : art. L. 233-9 du CIBS, vérifié le
// 30/12/2026 sur Légifrance. Aide au suivi sur CA encaissé HT (= TTC en
// franchise) ; ne remplace pas un avis fiscal personnalisé, ne modifie rien.
export const VAT_GAUGE_SOURCE = 'Art. L. 233-9 du CIBS, vérifié le 30/12/2026 sur Légifrance';
export const VAT_GAUGE_DISCLAIMER = 'Aide au suivi, ne remplace pas un avis fiscal personnalisé.';
export const VAT_SERVICES_BASE = 37500;
export const VAT_SERVICES_MAJORATED = 41250;
export const VAT_ALL_BASE = 85000;
export const VAT_ALL_MAJORATED = 93500;

export type VatGaugeState = 'vert' | 'orange' | 'rouge' | 'rouge_vif';

export interface VatGaugeRow {
  code: string;
  label: string;
  collectedHt: number;
  baseThreshold: number;
  majoratedThreshold: number;
  marginBeforeBase: number;
  marginBeforeMajorated: number;
  ratioOfBase: number;
  state: VatGaugeState;
  message: string;
}

const round = (v: number) => Math.round(v * 100) / 100;

export function vatGaugeRow(code: string, label: string, collectedHt: number, base: number, majorated: number): VatGaugeRow {
  const ca = round(Number(collectedHt) || 0);
  const state: VatGaugeState = ca >= majorated ? 'rouge_vif' : ca >= base ? 'rouge' : ca >= base * 0.8 ? 'orange' : 'vert';
  const message = state === 'rouge_vif'
    ? `Seuil majoré ${majorated} € dépassé : TVA dès le jour du dépassement, à vérifier sans délai.`
    : state === 'rouge'
      ? `Seuil de base ${base} € dépassé : TVA au 1er janvier suivant si le seuil majoré ${majorated} € n'est pas franchi.`
      : state === 'orange'
        ? `Alerte : 80 % du seuil de base ${base} € atteint, marge restante ${round(base - ca)} €.`
        : `${round((ca / base) * 1000) / 10} % du seuil de base ${base} €.`;
  return {
    code, label, collectedHt: ca,
    baseThreshold: base, majoratedThreshold: majorated,
    marginBeforeBase: round(base - ca), marginBeforeMajorated: round(majorated - ca),
    ratioOfBase: Math.round((ca / base) * 1000) / 1000,
    state, message,
  };
}

export interface VatGauge {
  year: number;
  basis: 'collected';
  source: string;
  disclaimer: string;
  activities: VatGaugeRow[];
  total: VatGaugeRow;
}

/** Jauge par activité (services) + total entreprise face au plafond toutes opérations. */
export function computeVatGauge(year: number, activities: Array<{ code: string; label: string; collectedHt: number }>): VatGauge {
  const rows = activities.map(a => vatGaugeRow(a.code, a.label, a.collectedHt, VAT_SERVICES_BASE, VAT_SERVICES_MAJORATED));
  const totalCa = round(rows.reduce((t, r) => t + r.collectedHt, 0));
  return {
    year, basis: 'collected', source: VAT_GAUGE_SOURCE, disclaimer: VAT_GAUGE_DISCLAIMER,
    activities: rows,
    total: vatGaugeRow('total', 'Total entreprise · toutes opérations', totalCa, VAT_ALL_BASE, VAT_ALL_MAJORATED),
  };
}
