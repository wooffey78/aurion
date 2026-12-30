// Audit final P0-P2 — tests de non-régression ciblés.
// Ces tests vérifient les correctifs critiques : statut serveur réel, verrouillage des documents
// émis, secrets Tiime chiffrés, montants TTC effectifs, cotisations, TVA (art. L. 233-3 du CIBS), SIRET et Blueprint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

test('P0-1 — le statut vert dépend réellement de /health (aucun libellé figé)', () => {
  const dashboard = read('assets/js/pages/dashboard.js');
  assert.match(dashboard, /id="server-status"/);
  assert.match(dashboard, /api\.health\(\)/);
  assert.match(dashboard, /Serveur injoignable/);
  assert.doesNotMatch(dashboard, /Système opérationnel/);
  assert.match(read('assets/css/app.css'), /\.status-dot\[data-state="down"\]/);
});

test('P0-3 — un justificatif lié à un document émis ne peut plus être supprimé', () => {
  const routes = read('backend/src/routes/documents.ts');
  assert.match(routes, /linkedToIssuedDocument/);
  assert.match(routes, /DOCUMENT_LOCKED/);
  assert.match(routes, /dl\.entity_type in \('quote','invoice'\)/);
});

test('P0-5 — les secrets Tiime sont chiffrés au repos et jamais renvoyés', () => {
  const admin = read('backend/src/routes/admin.ts');
  assert.match(admin, /encryptSecret/);
  assert.match(admin, /decryptSecret/);
  assert.match(admin, /apiSecret=[^\n]*seal\(/);
  assert.match(admin, /webhookSecret=[^\n]*seal\(/);
  assert.doesNotMatch(admin, /apiSecretConfigured:String/);
});

test('P0-7 — la remise est déduite une seule fois et le TTC effectif est stocké', () => {
  const routes = read('backend/src/routes/business.ts');
  assert.ok((routes.match(/p\.totalTtc,p\.totalTtc/g) || []).length >= 2, 'final_price_ttc doit porter le TTC effectif à la création et à la modification');
  assert.match(routes, /listPriceTtc:p\.listPriceTtc/);
  assert.match(routes, /discountTtc:p\.discountTtc/);
});

test('P0-7 (moteur) — 770 € moins 119 € de remise = 651 €, sans double déduction', async () => {
  const { computePricing } = await import('../dist/services/pricing.js');
  const result = computePricing({ partCost: 260, coefficientValue: 0, vatRate: 0, targetTtc: 770, discountTtc: 119 });
  assert.equal(result.listPriceTtc, 770);
  assert.equal(result.discountTtc, 119);
  assert.equal(result.totalTtc, 651);
  assert.equal(result.purchaseHt, 260);
});

test('P0-8 — sans lignes de cotisation, le taux URSSAF de l’activité sert de repli', () => {
  const routes = read('backend/src/routes/business.ts');
  assert.match(routes, /select urssaf_rate from activities where id=\$1 and organization_id=\$2/);
  assert.match(routes, /fallbackRate/);
  assert.match(routes, /Cotisations sociales/);
});

test('P0-10 / P0-12 — migration 130 : deux activités, cotisations et prix EasyWeb non écrasé', () => {
  const migration = read('backend/migrations/131_audit_p0_p2.sql');
  assert.match(migration, /'easyfixit'/);
  assert.match(migration, /'easyweb'/);
  assert.match(migration, /activity_contributions/);
  assert.match(migration, /public_price_ttc_cents=case[\s\S]*?is null or site_catalog_items\.public_price_ttc_cents=0/);
});

test('P0-11 — aucune TVA à 20 % inventée ; franchise en base (art. L. 233-3 du CIBS) par défaut', () => {
  const auth = read('backend/src/routes/auth.ts');
  const mentions = read('backend/src/services/mentions.ts');
  const pdf = read('backend/src/services/pdf.ts');
  const renderer = read('backend/src/services/document-renderer.ts');
  const siteQuote = read('backend/src/services/site-quote.ts');
  const businessProfile = read('backend/src/services/business-profile.ts');
  const admin = read('backend/src/routes/admin.ts');
  assert.doesNotMatch(auth, /'Activité principale','À configurer',null,20\)/);
  assert.match(mentions, /vat_rate \?\? 0/);
  // Mention exacte partagée par les modèles de devis et factures.
  assert.match(mentions, /export const VAT_FRANCHISE_NOTICE = 'TVA non applicable, art\. L\. 233-3 du CIBS';/);
  for (const source of [mentions, pdf, renderer, siteQuote, businessProfile, admin]) {
    assert.match(source, /VAT_FRANCHISE_NOTICE/);
    assert.doesNotMatch(source, /article 293 B du CGI/);
  }
  assert.doesNotMatch(mentions, /293 B/);
  // La garde de normalisation reconnaît l'ancienne mention pour la réécrire :
  // seul son motif de reconnaissance la vise, elle n'est émise nulle part.
  assert.match(mentions, /OLD_VAT_NOTICE_RE/);
  assert.match(mentions, /export function normalizeVatNotice/);
  assert.doesNotMatch(pdf, /TVA 20 %/);
  assert.match(pdf, /vatRate>0\?/);
});

test('P0-13 — SIREN/SIRET : clé de contrôle et cohérence vérifiées', async () => {
  const { isValidSiren, isValidSiret, organizationSchema } = await import('../dist/services/validation.js');
  assert.equal(isValidSiren('888485695'), true);
  assert.equal(isValidSiren('123456789'), false);
  assert.equal(isValidSiret('88848569500033'), true);
  assert.equal(isValidSiret('12345678901235'), false);
  assert.equal(organizationSchema.safeParse({ name: 'X', activity: 'Y', siren: '888485695', siret: '88848569500034' }).success, false);
  assert.equal(organizationSchema.safeParse({ name: 'X', activity: 'Y', siren: '888485695', siret: '88848569500033' }).success, true);
});

test('P0-4 / P0-18 — plus de « null » littéral ni de faux « profil 100 % »', () => {
  assert.match(read('assets/js/core/ui.js'), /String\(s\?\?''\)/);
  assert.match(read('assets/js/main.js'), /String\(s\?\?''\)/);
  const settings = read('assets/js/pages/dash/settings.js');
  assert.doesNotMatch(settings, /Profil complété à/);
  assert.match(settings, /Identité légale renseignée à/);
});

test('P0-14 — le brouillon est sauvegardé localement avant l’envoi différé', () => {
  const quote = read('assets/js/pages/dash/quote.js');
  assert.match(quote, /LOCAL_DRAFT_KEY/);
  assert.match(quote, /writeLocalDraft\(S\.quoteDraft\)/);
  assert.match(quote, /readLocalDraft\(\)/);
  assert.match(quote, /writeLocalDraft\(null\)/);
});

test('P0-16 / P0-17 — URL synchronisée avec l’écran et garde-fous anti-débordement', () => {
  assert.match(read('assets/js/pages/dashboard.js'), /history\.replaceState\(null,'',next\)/);
  const css = read('assets/css/app.css');
  assert.match(css, /\.content\{min-width:0;overflow-x:clip\}/);
  assert.match(css, /@media\(max-width:700px\)\{\.table-row/);
});

test('A — Blueprint Render : base aurion-postgres-test-2 déclarée, aucun secret en clair', () => {
  const yaml = read('render.yaml');
  assert.match(yaml, /name: aurion-postgres-test-2/);
  assert.match(yaml, /fromDatabase:[\s\S]*?name: aurion-postgres-test-2/);
  assert.doesNotMatch(yaml, /postgres(?:ql)?:\/\/[^\s"']*:[^\s"']*@/i);
});


test('mention TVA : normalisation des textes libres et motif e-facture alignés', () => {
  const mentions = read('backend/src/services/mentions.ts');
  const renderer = read('backend/src/services/document-renderer.ts');
  const ubl = read('backend/src/services/electronic-invoice-ubl.ts');
  const validate = read('backend/src/services/electronic-invoice-validate.ts');
  assert.match(mentions, /export function normalizeVatNotice/);
  assert.match(mentions, /normalizeVatNotice\(cleanMentionField\(c\.activity\.legal_notes\)\)/);
  assert.match(renderer, /sanitizeCgv\(x\.cgv_snapshot\|\|x\.activity_cgv/);
  assert.match(renderer, /normalizeVatNotice\(replaced\)/);
  assert.match(ubl, /VAT_EXEMPTION_REASON = VAT_FRANCHISE_NOTICE/);
  // Validation : nouveau motif émis, ancien motif encore accepté (documents archivés).
  assert.match(validate, /L\\\.\\s\*233-3\|293\\s\*B/);
});

test('URSSAF : bootstrap EasyFixit 21,98 % ventilé, EasyWeb-Dev BNC 25,8 %', () => {
  const profile = read('backend/src/services/business-profile.ts');
  assert.match(profile, /urssafRate: 21\.98/);
  assert.match(profile, /\{ name: 'Taxe CMA', rate: 0\.48 \}/);
  assert.match(profile, /urssafRate: 25\.8/);
  assert.match(profile, /insert into activity_contributions/);
});
