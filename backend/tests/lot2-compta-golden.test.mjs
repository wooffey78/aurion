// Lot 2 — Comptabilité/TVA/URSSAF/encaissé : golden chiffrés (14/12/2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.NODE_ENV ||= 'test';
process.env.DATABASE_URL ||= 'postgres://aurion:aurion@127.0.0.1:5432/aurion_test';
process.env.JWT_SECRET ||= 'lot2-test-jwt-secret-0123456789abcdef';
const { collectedPaymentsCte, internalMileageCost, purchaseVatTreatment, socialZeroWarning } = await import('../dist/services/collected-revenue.js');
const { splitByCategory, categoryAccounting, BUILTIN_REFERENTIAL_2026 } = await import('../dist/services/micro-referential.js');
const { thresholdStatuses } = await import('../dist/services/fiscal-calendar.js');
const { monthlyReportData } = await import('../dist/services/monthly-report.js');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('source unique encaissé : union paiements + payées sans ligne, factures non annulées', () => {
  const cte = collectedPaymentsCte({ org: '$1', activity: '$2' });
  assert.match(cte, /invoice_payments p join quotes q/);
  assert.match(cte, /union all/);
  assert.match(cte, /payment_status in \('paid','partially_paid'\)/);
  assert.match(cte, /not exists\(select 1 from invoice_payments p2/);
  assert.match(cte, /document_type='invoice'/);
  assert.match(cte, /'canceled','cancelled'/);
  // Tous les agrégats passent par la source unique, plus de requête paiements-seuls.
  for (const f of ['../src/services/accounting.ts', '../src/services/accounting-export.ts',
    '../src/services/monthly-report.ts', '../src/services/micro-referential.ts', '../src/routes/business.ts']) {
    assert.match(src(f), /collectedPaymentsCte/, f);
  }
  assert.match(src('../src/services/accounting-report.ts'), /monthlyAccounting\(organizationId,activityId,year\)/);
  assert.doesNotMatch(src('../src/services/accounting-report.ts'), /from invoice_payments p join quotes/);
  assert.doesNotMatch(src('../src/services/accounting-export.ts'), /from invoice_payments p join quotes/);
});

test('franchise en base (art. L. 233-3 du CIBS) : TVA achat définitive incluse, inconnue = alerte, jamais déductible', () => {
  // Pièce 100 € HT + livraison 8 €, TVA fournisseur 20 % => 21,60 € de charge définitive.
  assert.deepEqual(
    purchaseVatTreatment({ vatRate: 0, purchaseVatMode: 'auto', purchaseVatRate: 20, partCost: 100, shippingCost: 8 }),
    { rate: 20, definitive: 21.6, deductible: 0, warning: null });
  const unknown = purchaseVatTreatment({ vatRate: 0, purchaseVatMode: 'auto', purchaseVatRate: null, partCost: 100, shippingCost: 8 });
  assert.equal(unknown.definitive, 0);
  assert.match(unknown.warning, /art\. L\. 233-3 du CIBS/);
  assert.doesNotMatch(unknown.warning, /293 B/);
  // Assujetti 20 % : déductible, pas définitive.
  assert.deepEqual(
    purchaseVatTreatment({ vatRate: 20, purchaseVatMode: 'auto', purchaseVatRate: null, partCost: 100, shippingCost: 0 }),
    { rate: 20, definitive: 0, deductible: 20, warning: null });
  assert.equal(purchaseVatTreatment({ vatRate: 0, purchaseVatMode: 'exempt', purchaseVatRate: 20, partCost: 100 }).definitive, 0);
  // SQL compta : définitive ajoutée aux coûts, déductible seulement si vente > 0.
  const acc = src('../src/services/accounting.ts');
  assert.match(acc, /purchase_vat_definitive/);
  assert.match(acc, /internal_mileage\+purchase_vat_definitive/);
});

test('coût km interne compté aussi en mode client_price', () => {
  assert.equal(internalMileageCost({ mileage_mode: 'client_price', mileage_km: 20, mileage_internal_rate: 0.5, mileage_total: 30 }), 10);
  assert.equal(internalMileageCost({ mileage_mode: 'margin', mileage_km: 20, mileage_internal_rate: 0, mileage_total: 12 }), 12);
  // client_price sans taux interne : mileage_total est facturé, pas un coût inventé.
  assert.equal(internalMileageCost({ mileage_mode: 'client_price', mileage_km: 20, mileage_internal_rate: 0, mileage_total: 30 }), 0);
  assert.match(src('../../assets/js/core/forecast.js'), /client_price inclus/);
});

test('cotisations 0 avec encaissé = alerte explicite', () => {
  assert.match(socialZeroWarning(1000, 0), /0 €/);
  assert.equal(socialZeroWarning(1000, 215), null);
  assert.equal(socialZeroWarning(0, 0), null);
  assert.match(src('../../assets/js/pages/dash/other.js'), /data-social-zero-warning/);
});

test('catégories sur encaissé proratisé, résidu MO/km/remise inclus, sans lignes compté', async () => {
  const queries = [];
  const client = { query: async (sql) => {
    queries.push(sql);
    if (/micro_referential_versions/.test(sql)) return { rows: [] };
    if (/micro_rates/.test(sql)) return { rows: [] };
    return { rows: [
      // Franchise, encaissé 500/1000 : lignes 600 − remise 100, résidu 500 (MO/km) => HT encaissé 500 services.
      { invoice_id: 'a', collected_date: '2026-03-10', amount: 500, total_ttc: 1000, total_ht: 1000,
        doc_category: 'services_bic',
        items: [{ amountHt: 600, category: 'services_bic' }, { amountHt: -100, category: 'services_bic' }] },
      // Payée sans ligne (source unique), sans lignes : 1200 TTC / 1000 HT vente.
      { invoice_id: 'b', collected_date: '2026-03-12', amount: 1200, total_ttc: 1200, total_ht: 1000,
        doc_category: 'vente_bic', items: [] },
      // Non affecté : compté au CA/seuils, cotisations 0 + alerte.
      { invoice_id: 'c', collected_date: '2026-03-15', amount: 200, total_ttc: 200, total_ht: 200,
        doc_category: null, items: [] },
    ] };
  } };
  const r = await categoryAccounting('org', 'act', 2026, client);
  assert.match(queries.at(-1), /collected_payments/);
  assert.doesNotMatch(queries.at(-1), /date_trunc\('year',q\.created_at\)/);
  assert.equal(r.caHt, 1700);
  const services = r.rows.find(x => x.category === 'services_bic');
  assert.equal(services.caHt, 500);
  assert.equal(services.contributionsTotal, 109.9); // 500 × (21,2 + 0,3 + 0,48) %
  const vente = r.rows.find(x => x.category === 'vente_bic');
  assert.equal(vente.caHt, 1000);
  assert.equal(vente.contributionsTotal, 124); // 1000 × (12,3 + 0,1) %
  assert.equal(r.unassignedHt, 200);
  assert.ok(r.warnings.some(w => /non affecté/.test(w)));
});

test('split : remise négative non clampée', () => {
  const r = splitByCategory(
    [{ amountHt: 1000, category: 'services_bic' }, { amountHt: -100, category: 'services_bic' }],
    null, [BUILTIN_REFERENTIAL_2026], '2026-03-01');
  assert.equal(r.caHt, 900);
  assert.equal(r.contributionsTotal, 197.82); // 900 × 21,98 %
});

test('seuils : plafond global mixte 150 000 + 80 000 > 203 100 alerté', () => {
  const rows = thresholdStatuses(
    [{ kind: 'vente', caHt: 150000 }, { kind: 'services', caHt: 80000 }], 2026);
  const global = rows.find(x => x.kind === 'mixed_global');
  assert.equal(global.caHt, 230000);
  assert.ok(global.alertLevels.some(a => a.level === 100));
  assert.ok(rows.find(x => x.kind === 'vat_global'));
});

test('rapport mensuel : encaissé source unique, facturé sans brouillons/annulées', async () => {
  const queries = [];
  const exec = { query: async (sql) => {
    queries.push(sql);
    if (/caInvoicedTtc/.test(sql)) return { rows: [{ caInvoicedTtc: 1000, caCollectedTtc: 1200, expensesTtc: 0, quotesSentCount: 0, quotesAcceptedCount: 0, appointmentsCount: 0, overdueCount: 1, overdueTotalTtc: 640 }] };
    if (/invoicedTtc/.test(sql)) return { rows: [{ label: '2026-03', invoicedTtc: 1000, collectedTtc: 1200 }] };
    return { rows: [] };
  } };
  const report = await monthlyReportData(exec, 'org', '2026-03');
  assert.ok(queries.every(q => !/from invoice_payments p where p\.organization_id/.test(q)));
  assert.match(queries[0], /collected_payments/);
  assert.match(queries[0], /'draft'/);
  const kpis = report.sections[0].kpis;
  assert.equal(kpis.find(k => /encaissé/.test(k.label)).value, '1200,00 €');
});

test('UI historique mensuel : revenueHt/revenue + repli local, trésorerie encaissée', () => {
  const ui = src('../../assets/js/pages/dash/other.js');
  assert.match(ui, /m\.revenueHt\?\?m\.revenue/);
  assert.match(ui, /displayMonths/);
  assert.match(ui, /collectedMonthTtc/);
  assert.match(ui, /TVA d’achat définitive \(franchise en base, art\. L\. 233-3 du CIBS/);
  const biz = src('../src/routes/business.ts');
  assert.match(biz, /collectedTtc/);
  assert.match(biz, /cashForecast\.entries\+committedIn-forecastOutputs/);
});
