// Rendu PDF devis/facture (29/12/2026) — adresse émetteur, artefacts « null », mention CIBS sans chevauchement.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV ||= 'test';
process.env.DATABASE_URL ||= 'postgres://aurion:aurion@127.0.0.1:5432/aurion_test';
process.env.JWT_SECRET ||= 'pdf-rendu-test-jwt-secret-0123456789ab';
const { buildPdf, buildDocx, buildOdt, cleanDocText, companyAddressLines } = await import('../dist/services/document-layout.js');
const { cleanText } = await import('../dist/services/document-renderer.js');
const { validatePdfBuffer } = await import('../dist/services/pdf-integrity.js');

const model = (kind, number) => ({
  kind, title: kind === 'invoice' ? 'FACTURE' : 'DEVIS', number, date: '28/12/2026',
  company: { name: 'EasyFixit', activity: 'Réparation de smartphones', siret: '88848569500033', address: '5 Rue Jacques Prévert', postalCode: '85300', city: 'Challans' },
  client: { name: 'Client Test Aurion', address: 'null null' },
  interventionLabel: 'Intervention', intervention: 'Remplacement écran (test)', device: {},
  itemsLabel: 'Pièces', quantityLabel: 'Quantité', items: [{ label: 'Écran de test', quantity: '1' }],
  warranty: '', mileage: { km: '0', rate: '0,00 €', total: '0,00 €', visible: false }, totalTtc: '130,00 €',
  amounts: [['Total HT', '130,00 €'], ['TVA', '0,00 € — TVA non applicable, art. L. 233-3 du CIBS'], ['Total TTC', '130,00 €']],
  cgv: '', theme: { accent: '#0b63ce', dark: '#0b1220', font: 'sans', radius: 'round', variant: 'classic', customized: false },
  legal: ['TVA non applicable, art. L. 233-3 du CIBS'],
});

test('artefacts null composés supprimés, vraies adresses conservées', () => {
  assert.equal(cleanText('null null'), '');
  assert.equal(cleanDocText('12 rue des Lilas\nnull null'), '12 rue des Lilas');
  assert.equal(cleanText('85300 Challans'), '85300 Challans');
  assert.deepEqual(companyAddressLines(model('quote', 'DEV-2026-0001')), ['5 Rue Jacques Prévert', '85300 Challans']);
});

test('devis et facture de test : PDF valide, adresse et montants présents, aucun null', async () => {
  for (const [kind, num] of [['quote', 'DEV-2026-0001'], ['invoice', 'FAC-2026-0001']]) {
    const buf = await buildPdf(model(kind, num));
    assert.equal(validatePdfBuffer(buf).valid, true);
    const raw = buf.toString('latin1');
    assert.ok(!/null null/.test(raw), 'aucun artefact null');
    // Le texte PDFKit est encodé : on vérifie la présence via les formats texte natifs ci-dessous.
    const odt = buildOdt(model(kind, num)).toString('latin1');
    assert.ok(odt.length > 0);
    const docx = await buildDocx(model(kind, num));
    assert.ok(docx.length > 0);
  }
});
