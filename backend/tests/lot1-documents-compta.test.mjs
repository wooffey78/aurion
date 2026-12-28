// Lot 1 documents/comptabilité P0 (28/12/2026) — non-régression cahier points 1 à 3.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.NODE_ENV ||= 'test';
process.env.DATABASE_URL ||= 'postgres://aurion:aurion@127.0.0.1:5432/aurion_test';
process.env.JWT_SECRET ||= 'lot1-test-jwt-secret-0123456789abcdef';
const {
  collectedPaymentsCte, unreconciledLegacyCte, legacyUnreconciledWarning,
  roundToCent, htFromTtc, normalizeRatePercent, sumRatePercents, formatRatePercent,
} = await import('../dist/services/collected-revenue.js');
const { validatePdfBuffer, assertValidPdfBuffer } = await import('../dist/services/pdf-integrity.js');
const { documentStatusLabelFr } = await import('../dist/services/statuses.js');
const { buildPdf } = await import('../dist/services/document-layout.js');
const { themeForDocumentStyle } = await import('../dist/services/document-styles.js');
const forecast = await import('../../assets/js/core/forecast.js');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('point 2 — encaissé = paiements datés prouvés uniquement, aucun fallback fantôme', () => {
  const cte = collectedPaymentsCte({ org: '$1', activity: '$2' });
  assert.match(cte, /from invoice_payments p join quotes q/);
  assert.match(cte, /q\.activity_id=\$2/);
  assert.doesNotMatch(cte, /union all/);
  assert.doesNotMatch(cte, /amount_paid amount/);
  assert.doesNotMatch(cte, /payment_status in/);
  // Legacy explicite et traçable, hors encaissé.
  const legacy = unreconciledLegacyCte({ org: '$1', activity: '$2' });
  assert.match(legacy, /unreconciled_legacy/);
  assert.match(legacy, /not exists\(select 1 from invoice_payments/);
  assert.match(legacy, /q\.activity_id=\$2/);
  assert.match(legacyUnreconciledWarning(1, 130), /130,00 € non rapprochés/);
  assert.match(legacyUnreconciledWarning(1, 130), /pas compté en encaissé/);
  assert.equal(legacyUnreconciledWarning(0, 0), null);
});

test('point 2 — aucune copie du fallback dans dashboard, clients, PDF, historique local', () => {
  const biz = src('../src/routes/business.ts');
  assert.doesNotMatch(biz, /factures payées sans ligne de paiement \(saisie directe/);
  assert.doesNotMatch(biz, /else coalesce\(q\.amount_paid,0\) end\)::numeric collected_amount/);
  assert.match(biz, /unreconciledLegacyCte/);
  const clients = src('../src/services/clients.ts');
  assert.match(clients, /from invoice_payments p join quotes iq/);
  assert.match(clients, /unreconciled_legacy_ttc/);
  assert.doesNotMatch(clients, /case when payment_status='paid' then total_ttc/);
  for (const f of ['../src/services/document-renderer.ts', '../src/services/pdf.ts']) {
    assert.match(src(f), /collected_total/, f);
    assert.doesNotMatch(src(f), /paidTotal=isInvoice\?Number\(x\.amount_paid/, f);
  }
  const other = src('../../assets/js/pages/dash/other.js');
  assert.match(other, /activeActivityId/);
  assert.match(other, /invoice_payments/);
  assert.match(other, /localLegacyCount/);
  assert.doesNotMatch(other, /const paid=Number\(q\.amount_paid/);
});

test('point 2 — historique : avertissement cotisations manquantes et statuts traduits', () => {
  const acc = src('../src/services/accounting.ts');
  assert.match(acc, /Cotisations non calculables sur au moins un encaissement/);
  assert.match(acc, /unreconciledLegacyCte/);
  assert.equal(documentStatusLabelFr('paid'), 'Réglée');
  assert.equal(documentStatusLabelFr('partially_paid'), 'Partiellement réglée');
  assert.equal(documentStatusLabelFr('issued'), 'Émise');
  assert.equal(documentStatusLabelFr('draft'), 'Brouillon');
  assert.equal(documentStatusLabelFr('something_else'), 'Statut inconnu');
  const other = src('../../assets/js/pages/dash/other.js');
  assert.match(other, /statusLabelFr\(q\.status\)/);
  assert.doesNotMatch(other, /\$\{e\(q\.status\|\|''\)\}/);
  assert.match(src('../src/services/monthly-report.ts'), /documentStatusLabelFr/);
  assert.match(src('../src/services/accounting-report.ts'), /documentStatusLabelFr\(q\.payment_status\)/);
});

test('point 3 — précision : taux normalisés, additions exactes, montants au centime', () => {
  assert.equal(normalizeRatePercent(25.7900009), 25.79);
  assert.equal(normalizeRatePercent(25.8), 25.8);
  assert.equal(sumRatePercents([25.6, 0.2]), 25.8);
  assert.equal(sumRatePercents([21.2, 0.3, 0.48]), 21.98);
  assert.equal(formatRatePercent(25.7900009), '25,79 %');
  assert.equal(roundToCent(130), 130);
  assert.equal(roundToCent(130.11), 130.11);
  assert.equal(roundToCent(0.1 + 0.2), 0.3);
  assert.deepEqual(htFromTtc(130, 0), { ht: 130, vat: 0 });
  assert.deepEqual(htFromTtc(120, 20), { ht: 100, vat: 20 });
  const split = htFromTtc(10, 20);
  assert.equal(roundToCent(split.ht + split.vat), 10);
  // Front : mêmes règles.
  assert.equal(forecast.sumRates([25.6, 0.2]), 25.8);
  assert.equal(forecast.normalizeRate(25.7900009), 25.79);
  const derived = forecast.deriveAutomaticForecastAssumptions([], {
    contributions: [{ rate: 25.6, basis: 'ca_ht' }, { rate: 0.2, basis: 'ca_ht' }],
  });
  assert.equal(derived.reservePercent, 25.8);
});

test('point 1 — intégrité PDF : vide, tronqué et sans page refusés', () => {
  assert.equal(validatePdfBuffer(Buffer.alloc(0)).reason, 'empty');
  assert.equal(validatePdfBuffer(Buffer.from('%PDF-1.4 petit')).valid, false);
  const truncated = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj<</Type/Page>>endobj\n'),
    Buffer.alloc(300, 0x20),
  ]);
  assert.equal(validatePdfBuffer(truncated).reason, 'truncated_no_eof');
  assert.throws(() => assertValidPdfBuffer(truncated), /PDF_INVALID:truncated_no_eof/);
  const noPages = Buffer.concat([
    Buffer.from('%PDF-1.4\n'), Buffer.alloc(300, 0x20), Buffer.from('\n%%EOF'),
  ]);
  assert.equal(validatePdfBuffer(noPages).reason, 'no_pages');
});

test('point 1 — PDF natif généré valide, contenu et mention CIBS présents', async () => {
  const model = {
    kind: 'invoice', title: 'Facture', reminderLabel: 'FACTURE', number: 'FAC-2026-0001',
    date: '28/12/2026',
    company: { name: 'Easyfixit', activity: 'Réparation de smartphones', siret: '', address: '5 Rue Jacques Prévert', postalCode: '85300', city: 'Challans', website: '' },
    client: { name: 'Client test', address: '1 rue du Test', interventionAddress: '' },
    interventionLabel: 'Intervention', intervention: 'Remplacement écran',
    device: { serialNumber: '', imei: '' },
    itemsLabel: 'Pièces', quantityLabel: 'Qté',
    items: [{ label: 'Écran', quantity: '1' }],
    warranty: '', reminderPenalty: '',
    mileage: { km: '0', rate: '0,00 €', total: '0,00 €', visible: false },
    totalTtc: '130,00 €',
    amounts: [['Total HT', '130,00 €'], ['TVA', '0,00 € — TVA non applicable, art. L. 233-3 du CIBS'], ['Total TTC', '130,00 €']],
    cgv: '', theme: themeForDocumentStyle('aurion-classic'), legal: ['TVA non applicable, art. L. 233-3 du CIBS'],
  };
  const buffer = await buildPdf(model);
  const check = validatePdfBuffer(buffer);
  assert.equal(check.valid, true, check.reason);
  assert.ok(buffer.length > 1000);
  assert.match(buffer.subarray(0, 8).toString('latin1'), /^%PDF-/);
});

test('point 1 — document long multi-pages valide', async () => {
  const { themeForDocumentStyle: theme } = await import('../dist/services/document-styles.js');
  const model = {
    kind: 'quote', title: 'Devis', reminderLabel: 'DEVIS', number: 'DEV-2026-0001', date: '28/12/2026',
    company: { name: 'Easyfixit', activity: 'Réparation', siret: '', address: '', postalCode: '', city: 'Challans', website: '' },
    client: { name: 'Client', address: '', interventionAddress: '' },
    interventionLabel: 'Intervention', intervention: 'Diagnostic complet',
    device: {}, itemsLabel: 'Pièces', quantityLabel: 'Qté',
    items: Array.from({ length: 80 }, (_, i) => ({ label: `Ligne ${i + 1}`, quantity: '1' })),
    warranty: '', reminderPenalty: '', mileage: { km: '0', rate: '0,00 €', total: '0,00 €', visible: false },
    totalTtc: '130,00 €', amounts: [['Total TTC', '130,00 €']], cgv: '',
    theme: theme('aurion-classic'), legal: ['TVA non applicable, art. L. 233-3 du CIBS'],
  };
  const buffer = await buildPdf(model);
  assert.equal(validatePdfBuffer(buffer).valid, true);
});

test('point 1 — cache, stockage et envoi validés avant service', () => {
  const renderer = src('../src/services/document-renderer.ts');
  assert.match(renderer, /validatePdfBuffer\(cachedPdf\)/);
  assert.match(renderer, /assertValidPdfBuffer\(pdfBuf\)/);
  assert.match(renderer, /assertValidPdfBuffer\(await readPrivateObject\(keys\.pdf\)\)/);
  assert.match(renderer, /tpl\?\.updated_at/);
  const routes = src('../src/routes/documents.ts');
  assert.match(routes, /assertValidPdfBuffer\(buf\)/);
  assert.match(routes, /Content-Length/);
  assert.match(src('../src/services/email-outbox.ts'), /assertValidPdfBuffer\(await readPrivateObject/);
});
