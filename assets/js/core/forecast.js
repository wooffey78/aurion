// Projection indicative du nombre de factures : ce scénario ne remplace pas la comptabilité réelle.
export const DEFAULT_FORECAST_ASSUMPTIONS = Object.freeze({
  potentialClientsPerMonth: 0,
  averageTicketTtc: 0,
  averageTicketHt: 0,
  variableCostPerRepair: 0,
  fixedMonthlyCosts: 0,
  reservePercent: 0,
});

const number = (value, max) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(0, parsed)) : 0;
};
// Précision métier : montants au centime, taux au millième de point, additions
// de taux en millièmes entiers (25,6 + 0,2 = 25,8, jamais 25.800000000000004).
export const roundCent = value => Math.sign(Number(value)||0) * Math.round(Math.abs(Number(value)||0) * 100 + 1e-9) / 100;
export const normalizeRate = value => Math.sign(Number(value)||0) * Math.round(Math.abs(Number(value)||0) * 1000 + 1e-9) / 1000;
export const sumRates = values => values.reduce((sum, v) => sum + Math.round(normalizeRate(v) * 1000), 0) / 1000;

export function normalizeForecastAssumptions(value = {}) {
  return {
    potentialClientsPerMonth: Math.round(number(value.potentialClientsPerMonth, 10000) * 10) / 10,
    averageTicketTtc: roundCent(number(value.averageTicketTtc, 1000000)),
    averageTicketHt: roundCent(number(value.averageTicketHt, 1000000)),
    variableCostPerRepair: roundCent(number(value.variableCostPerRepair, 1000000)),
    fixedMonthlyCosts: roundCent(number(value.fixedMonthlyCosts, 10000000)),
    reservePercent: normalizeRate(number(value.reservePercent, 100)),
  };
}


/** Hypothèses calculées à partir des documents récents et des taux de l'activité sélectionnée.
 * Aucun paramètre n'est demandé à l'utilisateur. Les charges fixes restent à zéro tant qu'Aurion
 * ne dispose pas d'écritures récurrentes structurées pour cette activité : on n'invente pas de coût. */
export function deriveAutomaticForecastAssumptions(documents = [], activity = {}, now = new Date()) {
  const startSixMonths = new Date(now.getFullYear(), now.getMonth() - 5, 1);
  const startTwelveMonths = new Date(now.getFullYear(), now.getMonth() - 11, 1);
  const excludedStatuses = new Set(['canceled', 'cancelled', 'annulé', 'annule', 'void', 'deleted']);
  const recent = (Array.isArray(documents) ? documents : []).map(document => {
    const date = new Date(document?.created_at || document?.createdAt || document?.updated_at || '');
    return { document, date };
  }).filter(({ document, date }) => {
    const status = String(document?.status || '').trim().toLowerCase();
    return Number.isFinite(date.getTime()) && date <= now && date >= startTwelveMonths
      && !excludedStatuses.has(status);
  });
  // Même fenêtre de six mois pour le volume, le ticket et les coûts : ne pas diviser
  // un volume semestriel par un ticket calculé sur douze mois.
  const recentWindow = recent.filter(({ date }) => date >= startSixMonths);
  const invoices = recentWindow.filter(({ document }) => document?.document_type === 'invoice');
  const recentInvoices = invoices;
  // 15.4.70 — les devis SIGNÉS sont définis AVANT le choix de l'échantillon : l'ancien ordre
  // utilisait quoteSamples dans une zone morte temporelle (Cannot access 'quoteSamples'
  // before initialization) et cassait tout le tableau de bord.
  const quoteSamples = recentWindow.filter(({ document }) => document?.document_type === 'quote' && String(document?.status || '').trim().toLowerCase() === 'accepted');
  const sample = invoices.length ? invoices : quoteSamples;

  const average = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const positiveNumber = value => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  };
  const ticketValues = sample.map(({ document }) => positiveNumber(document.total_ttc)).filter(value => value > 0);
  const ticketHtValues = sample.map(({ document }) => {
    const snapshotBaseHt = positiveNumber(document?.calculation_snapshot?.result?.baseRevenueHt);
    if (snapshotBaseHt > 0) return snapshotBaseHt;
    // Base cotisations = HT total, km facturé inclus (même assiette que la compta encaissé).
    const explicitHt = positiveNumber(document.total_ht);
    if (explicitHt > 0) return explicitHt;
    const ttc = positiveNumber(document.total_ttc);
    const vatRate = positiveNumber(document.vat_rate);
    return ttc > 0 ? roundCent(ttc / (1 + normalizeRate(vatRate) / 100)) : 0;
  }).filter(value => value > 0);
  const directCost = document => {
    const parts = positiveNumber(document.part_cost);
    const shipping = positiveNumber(document.shipping_cost);
    const labor = positiveNumber(document.labor_internal_cost_ht);
    // Coût km interne dans tous les modes dès qu'un taux interne existe (client_price inclus).
    const mileage = positiveNumber(document.mileage_internal_rate) > 0
      ? positiveNumber(document.mileage_km) * positiveNumber(document.mileage_internal_rate)
      : (document.mileage_mode === 'margin' ? positiveNumber(document.mileage_total) : 0);
    // Franchise (vente 0 %) : TVA d'achat définitive au taux fournisseur ; inconnu = 0 + alerte.
    const vatRateDoc = positiveNumber(document.vat_rate ?? activity.vat_rate ?? 0);
    const purchaseVatKnown = document.purchase_vat_rate !== null && document.purchase_vat_rate !== undefined && document.purchase_vat_rate !== '';
    if (document.purchase_vat_mode !== 'exempt' && vatRateDoc === 0 && !purchaseVatKnown && (parts + shipping) > 0) purchaseVatUnknown = true;
    const purchaseVatRate = document.purchase_vat_mode === 'exempt'
      ? 0
      : (purchaseVatKnown ? positiveNumber(document.purchase_vat_rate) : vatRateDoc);
    return roundCent(parts + shipping + labor + mileage + (parts + shipping) * normalizeRate(purchaseVatRate) / 100);
  };
  let purchaseVatUnknown = false;
  const costValues = sample.map(({ document }) => directCost(document));
  const configuredContributions = Array.isArray(activity.contributions)
    ? activity.contributions.filter(item => item && item.rate !== null && item.rate !== undefined
      && String(item.basis || 'ca_ht').toLowerCase() === 'ca_ht')
    : [];
  let reservePercent = 0;
  let reserveSource = 'Aucun taux de cotisations disponible : provision à 0 %.';
  if (configuredContributions.length) {
    reservePercent = sumRates(configuredContributions.map(item => item.rate));
    reserveSource = 'Somme des taux de cotisations configurés pour cette activité.';
  } else {
    const rawActivityRate = activity.urssaf_rate ?? activity.urssafRate;
    if (rawActivityRate !== null && rawActivityRate !== undefined && rawActivityRate !== '') {
      reservePercent = normalizeRate(rawActivityRate);
      reserveSource = 'Taux de cotisations configuré pour cette activité.';
    } else {
      const historicalRates = sample.map(({ document }) => {
        if (Array.isArray(document.contribution_snapshot) && document.contribution_snapshot.length) {
          return sumRates(document.contribution_snapshot
            .filter(item => item && String(item.basis || 'ca_ht').toLowerCase() === 'ca_ht')
            .map(item => item.rate));
        }
        if (document.urssaf_rate !== null && document.urssaf_rate !== undefined) return normalizeRate(document.urssaf_rate);
        return null;
      }).filter(value => value !== null);
      if (historicalRates.length) {
        reservePercent = normalizeRate(average(historicalRates));
        reserveSource = 'Taux moyens enregistrés dans les documents récents.';
      }
    }
  }
  // 15.4.62 — le prévisionnel PREND LES DEVIS EN COMPTE : le volume mensuel retient les
  // factures récentes ET les devis récents (document_type='quote' non annulé), sinon une
  // activité qui devisse sans encore facturer restait à 0 facture/mois.
  // 15.4.66 (consigne éditeur) : seuls les devis SIGNÉS (acceptés par le client) entrent dans
  // les calculs — un devis non signé n'est pas pris en compte, ni dans les entrées prévues,
  // ni dans ce scénario dérivé des documents récents.
  const projectedCount = recentInvoices.length + quoteSamples.length;
  const normalized = normalizeForecastAssumptions({
    potentialClientsPerMonth: projectedCount / 6,
    averageTicketTtc: average(ticketValues),
    averageTicketHt: average(ticketHtValues),
    variableCostPerRepair: average(costValues),
    fixedMonthlyCosts: 0,
    reservePercent,
  });
  const fromInvoices = invoices.length > 0;
  return {
    ...normalized,
    metadata: {
      recentInvoiceCount: recentInvoices.length,
      sampleCount: sample.length,
      sampleSource: fromInvoices ? 'factures récentes' : (quoteSamples.length ? 'devis signés récents (aucune facture récente)' : 'aucun document récent'),
      volumeNote: projectedCount
        ? (recentInvoices.length ? 'Moyenne des factures' : 'Moyenne des devis signés') + (recentInvoices.length && quoteSamples.length ? ' et devis signés' : '') + ' créés sur les 6 derniers mois.'
        : 'Aucun document récent : Aurion retient 0 facture par mois faute d\u2019historique.',
      ticketNote: ticketValues.length
        ? 'Ticket moyen calculé à partir des ' + (fromInvoices ? 'factures' : 'devis signés récents') + ' disponibles.'
        : 'Aucun montant de document récent exploitable.',
      ticketHtNote: ticketHtValues.length
        ? 'Moyenne de la base HT retenue pour la provision, hors déplacement refacturé au client.'
        : 'Aucune base HT exploitable : la provision reste à 0 € tant que les documents ne contiennent pas de base HT.',
      costNote: costValues.length
        ? 'Coût direct moyen d’après les coûts enregistrés sur ces documents.'
        : 'Aucun document récent permettant d’estimer les coûts directs.',
      fixedCostsNote: 'Aucune charge fixe récurrente structurée n’est enregistrée pour cette activité : 0 € retenu plutôt qu’un montant inventé.',
      reserveNote: reserveSource,
      purchaseVatWarning: purchaseVatUnknown ? 'TVA d’achat non renseignée en franchise en base (art. L. 233-3 du CIBS) : charge définitive absente des coûts prévisionnels. Renseignez le taux fournisseur (ex. 20 %).' : null,
    },
  };
}

export function calculateForecast(value = {}) {
  const assumptions = normalizeForecastAssumptions(value);
  const repairsPerMonth = assumptions.potentialClientsPerMonth;
  const monthlyEntries = roundCent(repairsPerMonth * assumptions.averageTicketTtc);
  const monthlyVariableCosts = roundCent(repairsPerMonth * assumptions.variableCostPerRepair);
  // Les cotisations configurées par Aurion ont pour base le chiffre d'affaires HT.
  const monthlyEntriesHt = roundCent(repairsPerMonth * assumptions.averageTicketHt);
  const monthlyReserve = roundCent(monthlyEntriesHt * assumptions.reservePercent / 100);
  const monthlyOutputs = monthlyVariableCosts + assumptions.fixedMonthlyCosts + monthlyReserve;
  return {
    assumptions,
    periods: [1, 3, 6, 12].map(months => ({
      months, repairs: repairsPerMonth * months,
      entries: monthlyEntries * months,
      // 15.4.63 — projection HT par horizon : le « Détail » affiche les valeurs du scénario
      // (volume × ticket HT) au lieu des compteurs backend, souvent vides sans paiements.
      entriesHt: monthlyEntriesHt * months,
      variableCosts: monthlyVariableCosts * months,
      fixedCosts: assumptions.fixedMonthlyCosts * months,
      reserve: monthlyReserve * months,
      outputs: monthlyOutputs * months,
      net: (monthlyEntries - monthlyOutputs) * months,
    })),
  };
}
