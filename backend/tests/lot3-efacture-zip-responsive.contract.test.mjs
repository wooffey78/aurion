// Lot 3 P0 — e-facture (lignes de vente, UBL/CII, validateur), ZIP, PATCH
// paramètres non destructifs, PDF = écran, responsive smartphone.
// Exécution : node --experimental-strip-types --test backend/tests/lot3-efacture-zip-responsive.contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../..', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const distReady = existsSync(new URL('../dist/services/electronic-invoice-ubl.js', import.meta.url));
const skipDist = distReady ? false : 'dist/ absent : lancer « npm --prefix backend run build » avant';
const { generateUblInvoice, frenchVatId, dateIsoParis } = distReady ? await import('../dist/services/electronic-invoice-ubl.js') : {};
const { generateCiiInvoice } = distReady ? await import('../dist/services/electronic-invoice-cii.js') : {};
const { buildElectronicSaleLines } = distReady ? await import('../dist/services/electronic-lines.js') : {};
let validate = null;
try { validate = distReady ? await import('../dist/services/electronic-invoice-validate.js') : null; } catch { validate = null; }

const doc = (over = {}) => ({
  number: 'FAC-2026-0001', issueDate: '2026-01-01T00:30:00+01:00', dueDate: '2026-01-31',
  currency: 'EUR', operationCategory: 'PS', vatOnPayment: false, deliveryAddress: null,
  seller: { name: 'Easyfixit', siren: '123456789', siret: '12345678900011', address: '5 Rue Jacques Prévert', postalCode: '85300', city: 'Challans', email: null },
  buyer: { name: 'Client Pro', siren: '987654321', address: '8 avenue du Test\n69003 Lyon', email: null },
  lines: [{ label: 'Écran (vente)', quantity: 1, unitPrice: 100, net: 100 }, { label: 'Main-d’œuvre', quantity: 1, unitPrice: 50, net: 50 }],
  vatRate: 0, vatAmount: 0, netTotal: 150, grossTotal: 150, prepaidAmount: 40, ...over,
});
const expected = d => ({
  operationCategory: d.operationCategory, buyerSiren: d.buyer.siren, vatOnPayment: d.vatOnPayment,
  deliveryAddress: d.deliveryAddress, netTotal: d.netTotal, vatAmount: d.vatAmount,
  grossTotal: d.grossTotal, vatRate: d.vatRate, lineCount: d.lines.length,
  prepaidAmount: d.prepaidAmount || 0, allowanceAmount: d.allowanceAmount || 0, currency: d.currency,
});

test('lignes e-facture : prix de vente uniquement, jamais le prix d’achat', { skip: skipDist }, () => {
  const row = { total_ht: 150, part_cost: 50, shipping_cost: 8, labor_selling_ht: 0, intervention: 'Réparation écran', mileage_mode: 'margin', mileage_total: 20 };
  const { lines, allowanceAmount } = buildElectronicSaleLines(row, [
    { label: 'Écran', quantity: 1, unit_price: 100, unit_cost: 50, kind: 'part' },
  ]);
  assert.equal(allowanceAmount, 0);
  assert.deepEqual(lines.map(l => [l.label, l.net]), [['Écran', 100], ['Réparation écran', 50]]);
  assert.ok(!JSON.stringify(lines).includes('50.00') || lines[1].net === 50);
  assert.ok(!lines.some(l => l.label.includes('livraison')), 'shipping_cost (achat) absent');
});

test('lignes e-facture : remise = AllowanceCharge, pas de refus ni ligne négative', { skip: skipDist }, () => {
  const { lines, allowanceAmount } = buildElectronicSaleLines(
    { total_ht: 120, intervention: 'Réparation', mileage_mode: 'margin' },
    [{ label: 'Écran', quantity: 1, unit_price: 100 }, { label: 'Pose', quantity: 1, unit_price: 50 }],
  );
  assert.equal(allowanceAmount, 30);
  assert.equal(lines.reduce((s, l) => s + l.net, 0) - allowanceAmount, 120);
});

test('UBL franchise art. L. 233-3 du CIBS : ordre XSD, BT-151, adresse structurée, payable = TTC − payé', { skip: skipDist }, () => {
  const d = doc();
  const xml = generateUblInvoice(d);
  assert.ok(xml.indexOf('<cac:TaxTotal>') < xml.indexOf('<cac:LegalMonetaryTotal>'));
  assert.ok(xml.indexOf('<cac:LegalMonetaryTotal>') < xml.indexOf('<cac:InvoiceLine>'));
  assert.ok(xml.includes('<cac:TaxSubtotal>') && xml.indexOf('<cac:TaxSubtotal>') > xml.indexOf('<cac:TaxTotal>'));
  assert.equal((xml.match(/ClassifiedTaxCategory/g) || []).length, 4, 'BT-151 par ligne (ouverture+fermeture ×2)');
  assert.ok(xml.includes('<cbc:CityName>Challans</cbc:CityName>') && xml.includes('<cbc:PostalZone>85300</cbc:PostalZone>'));
  assert.ok(xml.includes('<cbc:CityName>Lyon</cbc:CityName>'));
  assert.ok(xml.includes('L. 233-3 du CIBS') && xml.includes('<cbc:PrepaidAmount currencyID="EUR">40.00</cbc:PrepaidAmount>'));
  assert.ok(xml.includes('<cbc:PayableAmount currencyID="EUR">110.00</cbc:PayableAmount>'));
  assert.ok(xml.includes('<cbc:IssueDate>2026-01-01</cbc:IssueDate>'), 'date Paris, pas UTC');
  assert.ok(!xml.includes('ActualDeliveryDate'), 'date de livraison non inventée');
  if (validate) assert.deepEqual(validate.validateUbl(xml, expected(d)).issues, []);
});

test('UBL catégorie S : identifiant TVA vendeur BT-31 dérivé du SIREN', { skip: skipDist }, () => {
  const d = doc({ vatRate: 20, vatAmount: 30, grossTotal: 180, prepaidAmount: 0 });
  const xml = generateUblInvoice(d);
  assert.ok(xml.includes(`<cbc:CompanyID>${frenchVatId('123456789')}</cbc:CompanyID>`));
  if (validate) assert.deepEqual(validate.validateUbl(xml, expected(d)).issues, []);
  assert.throws(() => generateUblInvoice(doc({ vatAmount: 10 })), /L\. 233-3/, 'E avec TVA refusée');
});

test('CII : devise, ordre produit, adresse, DuePayable = TTC − payé', { skip: skipDist }, () => {
  const d = doc();
  const xml = generateCiiInvoice(d);
  assert.ok(xml.includes('<ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>'));
  assert.ok(xml.indexOf('<ram:SpecifiedTradeProduct>') > xml.indexOf('<ram:SpecifiedLineTradeSettlement>'));
  assert.ok(xml.includes('<ram:PostcodeCode>85300</ram:PostcodeCode>') && xml.includes('<ram:CityName>Challans</ram:CityName>'));
  assert.ok(xml.includes('<ram:TotalPrepaidAmount>40.00</ram:TotalPrepaidAmount>'));
  assert.ok(xml.includes('<ram:DuePayableAmount>110.00</ram:DuePayableAmount>'));
  assert.ok(xml.includes('schemeIdentifier="0009">12345678900011'));
  if (validate) assert.deepEqual(validate.validateCii(xml, expected(d)).issues, []);
});

test('validateur : payable falsifié et subtotal hors TaxTotal détectés', { skip: !validate && 'fast-xml-parser absent' }, () => {
  const d = doc();
  const xml = generateUblInvoice(d).replace('>110.00</cbc:PayableAmount>', '>150.00</cbc:PayableAmount>');
  const r = validate.validateUbl(xml, expected(d));
  assert.ok(r.issues.some(i => i.rule === 'BR-CO-16'));
});

test('date Paris et TVA FR', { skip: skipDist }, () => {
  assert.equal(dateIsoParis('2026-01-01T00:30:00+01:00'), '2026-01-01');
  assert.match(frenchVatId('123456789'), /^FR\d{2}123456789$/);
});

test('contrats : e-reporting payées, ZIP honnête, PATCH non destructifs, PDF dû', () => {
  const ereporting = read('backend/src/services/electronic-ereporting.ts');
  assert.match(ereporting, /q\.status in \('issued', 'paid'\)/);
  const outgoing = read('backend/src/services/electronic-outgoing.ts');
  assert.match(outgoing, /buildElectronicSaleLines/);
  assert.doesNotMatch(outgoing, /cents\(row\.part_cost\)|cents\(row\.shipping_cost\)/);
  assert.match(outgoing, /\['issued', 'paid'\]/);
  const documents = read('backend/src/routes/documents.ts');
  assert.doesNotMatch(documents, /require\('node:crypto'\)/);
  assert.match(documents, /erreurs-export\.json/);
  assert.match(documents, /X-Aurion-Export-Failures/);
  assert.match(documents, /renderDocument\(org,d\.id/);
  assert.match(documents, /for\(const a of activities\)/);
  const org = read('backend/src/routes/organizations.ts');
  assert.match(org, /PATCH non destructif/);
  assert.ok(org.indexOf('const identitySupplied') < org.indexOf('const keep ='), 'identitySupplied capturé avant mutation keep()');
  assert.doesNotMatch(org, /app\.get\("\/organization"[\s\S]{0,200}syncPrimaryActivityFromOrganization/);
  const business = read('backend/src/routes/business.ts');
  assert.match(business, /autoFiscalDetect===true/);
  assert.match(business, /coalesce\(nullif\(cgv_text/);
  const renderer = read('backend/src/services/document-renderer.ts');
  assert.match(renderer, /amountDue/);
  assert.doesNotMatch(renderer, /PART_COST_HT:money|LABOR_HT:money\(x\.margin/);
  const pdf = read('backend/src/services/pdf.ts');
  assert.doesNotMatch(pdf, /\['Livraison HT',Number\(x\.shipping_cost/);
  assert.match(pdf, /Reste à régler TTC/);
});

test('contrats responsive : toasts, menu, lignes devis cartes, champs vides', () => {
  const css = read('assets/css/app.css');
  const tail = css.slice(css.indexOf('Lot 3 P0 — responsive'));
  assert.match(tail, /\.toast-region\{z-index:600/);
  assert.match(tail, /body\.keyboard-open \.toast-region\{display:grid/);
  assert.match(tail, /--aurion-keyboard-inset/);
  assert.match(tail, /\.sidebar\{max-width:100vw;max-height:100dvh/);
  assert.match(tail, /\.lines-scroll \.line-row,\.line-row\{[^}]*min-width:0/);
  assert.match(tail, /\.client-grid\{grid-template-columns:repeat\(auto-fill,minmax\(min\(310px,100%\),1fr\)\)\}/);
  const quote = read('assets/js/pages/dash/quote.js');
  assert.match(quote, /el\.disabled=Boolean\(v\)/);
  assert.match(quote, /api\.updateClient\(submitClientId,completion\)/);
  assert.match(quote, /aria-label="Prix de vente HT"/);
});
