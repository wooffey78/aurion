// Mentions légales « null » + CGV « Nouvelle entreprise » (production 30/12/2026).
// Reproduction exacte : payment_terms/insurance_info/mediator_info = chaîne « null »,
// legal_notes = mention CIBS, CGV figée avec le nom provisoire d'onboarding.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV ||= 'test';
process.env.DATABASE_URL ||= 'postgres://aurion:aurion@localhost:5432/aurion_test';
process.env.JWT_SECRET ||= 'pdf-mentions-test-jwt-secret-0123456789';
const { computeMentions, mentionLines, cleanMentionField, VAT_FRANCHISE_NOTICE } = await import('../dist/services/mentions.js');
const { sanitizeCgv } = await import('../dist/services/document-renderer.js');
const { buildPdf } = await import('../dist/services/document-layout.js');
const { validatePdfBuffer } = await import('../dist/services/pdf-integrity.js');

const ctx = (kind) => ({
  kind, profileCode: 'smartphone-repair',
  company: { name: 'Easyfixit', siret: '88848569500033', siren: '888485695' },
  activity: { legal_form: 'null', payment_terms: 'null', insurance_info: 'null', mediator_info: 'null', legal_notes: VAT_FRANCHISE_NOTICE, quote_validity_days: 30, vat_rate: 0 },
});
const CGV_AVANT = "Conditions générales applicables aux prestations de Nouvelle entreprise. Le devis accepté définit le périmètre, les fournitures, les prestations, les prix et les délais. Toute modification hors périmètre fait l'objet d'un accord complémentaire. Les garanties applicables sont celles indiquées sur le document.";

test('aucune ligne « null » dans les mentions devis et facture', () => {
  for (const kind of ['quote', 'invoice']) {
    const lines = mentionLines(computeMentions(ctx(kind)));
    assert.ok(!lines.some(l => /^(null|undefined)$/i.test(l.trim())), kind);
    assert.ok(lines.some(l => l.includes('art. L. 233-3 du CIBS')), 'CIBS conservée ' + kind);
  }
  const inv = mentionLines(computeMentions(ctx('invoice')));
  assert.ok(inv.some(l => l.startsWith('Paiement à réception')), 'conditions de paiement par défaut restaurées');
  assert.equal(cleanMentionField('null'), '');
  assert.equal(cleanMentionField('Assurance RC pro n° 123'), 'Assurance RC pro n° 123');
});

test('CGV : nom provisoire remplacé par Easyfixit, reste inchangé', () => {
  const apres = sanitizeCgv(CGV_AVANT, 'Easyfixit');
  assert.ok(apres.includes('prestations de Easyfixit.'));
  assert.ok(!apres.includes('Nouvelle entreprise'));
  assert.equal(apres.replace('Easyfixit', 'Nouvelle entreprise'), CGV_AVANT);
  assert.equal(sanitizeCgv(CGV_AVANT, 'Nouvelle entreprise'), CGV_AVANT);
});

test('PDF devis/facture corrigés valides, montants inchangés', async () => {
  for (const [kind, num] of [['quote', 'DEV-2026-0001'], ['invoice', 'FAC-2026-0001']]) {
    const legal = mentionLines(computeMentions(ctx(kind)).filter(m => m.key !== 'identity'));
    const buf = await buildPdf({
      kind, title: kind === 'invoice' ? 'FACTURE' : 'DEVIS', number: num, date: '28/12/2026',
      company: { name: 'Easyfixit', activity: 'Réparation de smartphones', address: '5 Rue Jacques Prévert', postalCode: '85300', city: 'Challans' },
      client: { name: 'Client Test Aurion', address: '1 Rue du Test, 85300 Challans' },
      interventionLabel: 'Type de réparation', intervention: 'Remplacement écran smartphone (test)', device: {},
      itemsLabel: 'Pièces', quantityLabel: 'Quantité', items: [],
      warranty: '', mileage: { km: '0', rate: '0,00 €', total: '0,00 €', visible: false }, totalTtc: '130,00 €',
      amounts: [['Total HT', '130,00 €'], ['TVA', '0,00 € — TVA non applicable, art. L. 233-3 du CIBS'], ['Total TTC', '130,00 €']],
      cgv: sanitizeCgv(CGV_AVANT, 'Easyfixit'),
      theme: { accent: '#0b63ce', dark: '#0b1220', font: 'sans', radius: 'round', variant: 'classic', customized: false },
      legal,
    });
    assert.equal(validatePdfBuffer(buf).valid, true, num);
  }
});
