// Lot 3 (cahier points 4, 5, 8, 10) — fiscalité et parcours métier.
// Contrats : modules sans écran jamais activés, aucun fallback TVA 20 %,
// nature BIC/BNC confirmée sans recalcul des taux, conversion devis sans
// envoi implicite, confirmations des actions sensibles, mention CIBS au détail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODULE_MATRIX, NAV_ITEMS, hiddenViews, isModuleAvailable } from '../../assets/js/core/navigation.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = p => readFileSync(path.join(root, p), 'utf8');

test('point 4 — matrice modules : tout module disponible a un écran, les autres sont « à venir »', () => {
  const views = new Set([...NAV_ITEMS.map(i => i.id), 'quote', 'treasury', 'account']);
  assert.equal(new Set(MODULE_MATRIX.map(m => m.key)).size, MODULE_MATRIX.length);
  for (const m of MODULE_MATRIX) {
    if (m.availability === 'available') assert.ok(views.has(m.view), `${m.key} sans écran (${m.view})`);
    else { assert.equal(m.availability, 'coming_soon'); assert.equal(m.view, null, `${m.key} à venir avec écran`); }
  }
  for (const key of ['maintenance', 'devices', 'automation', 'ai']) assert.equal(isModuleAvailable(key), false, key);
  for (const key of ['stock', 'support', 'agenda', 'accounting', 'chantiers', 'forecast']) assert.equal(isModuleAvailable(key), true, key);
  // Le catalogue SQL (001 + 126) et la matrice couvrent exactement les mêmes clés.
  const sql = read('backend/migrations/001_initial.sql') + read('backend/migrations/126_module_catalog_v2.sql');
  for (const m of MODULE_MATRIX) assert.ok(sql.includes(`('${m.key}'`), `clé ${m.key} absente du catalogue SQL`);
  // Miroir serveur identique (clés, vues, disponibilités).
  const server = read('backend/src/services/module-matrix.ts');
  for (const m of MODULE_MATRIX) {
    assert.ok(server.includes(`key: "${m.key}"`), `miroir serveur sans ${m.key}`);
    assert.ok(server.includes(`key: "${m.key}", view: ${m.view ? `"${m.view}"` : 'null'}, availability: "${m.availability}"`), `miroir serveur divergent pour ${m.key}`);
  }
});

test('point 4 — API modules : activation refusée sans écran, jamais présentée comme activée', () => {
  const routes = read('backend/src/routes/modules.ts');
  assert.match(routes, /MODULE_COMING_SOON/);
  assert.match(routes, /requestedEnabled/);
  assert.match(routes, /enabled:Boolean\(row\.enabled\)&&availability==="available"/);
  const settings = read('assets/js/pages/dash/settings.js');
  assert.match(settings, /Modules et écrans/);
  assert.match(settings, /À venir/);
  assert.match(settings, /COMING_SOON_QUESTIONS/);
  // Paramètres ne réécrit plus le questionnaire en perdant les réponses avancées.
  assert.match(settings, /const q=\{\.\.\.\(S\.company\?\.configuration_data\?\.questionnaire\|\|\{\}\)\}/);
  const onboarding = read('assets/js/pages/onboarding.js');
  assert.match(onboarding, /maintenance','Gérer des contrats d’entretien récurrents — à venir/);
  assert.match(onboarding, /!\['maintenance','device'\]\.includes\(k\)/);
  assert.ok(hiddenViews({ chantiers: 'Non' }).has('chantiers'));
});

test('point 5 — aucun fallback TVA 20 % visuel ou métier', () => {
  const quote = read('assets/js/pages/dash/quote.js');
  assert.doesNotMatch(quote, /vat_rate\?\?a\.vat_rate\?\?20/);
  assert.match(quote, /TVA à confirmer \(aucun taux appliqué par défaut\)/);
  assert.match(quote, /franchise en base · TVA 0 % · TVA non applicable, art\. L\. 233-3 du CIBS/);
  const settings = read('assets/js/pages/dash/settings.js');
  assert.doesNotMatch(settings, /vat_rate\?\?20|vatRate:Number\(fiscal\.vatRate/);
  assert.match(settings, /ne recalcule\s*\n?\s*\/\/ jamais les taux/);
});

test('point 5 — nature BIC/BNC confirmée par l’utilisateur, sans recalcul des taux', () => {
  const settings = read('assets/js/pages/dash/settings.js');
  assert.match(settings, /Nature de l’activité \(BIC \/ BNC\)/);
  assert.match(settings, /services_bic','Prestations de services commerciales ou artisanales \(BIC\)/);
  assert.match(settings, /services_bnc','Autres prestations de services/);
  assert.match(settings, /Je confirme cette nature d’activité — ne pas recalculer mes taux/);
  assert.match(settings, /fiscalNatureConfirmed:Boolean/);
  const business = read('backend/src/routes/business.ts');
  assert.match(business, /fiscalNature: z\.enum\(\['vente_bic','services_bic','services_bnc','services_bnc_cipav','specific'\]\)/);
  assert.match(business, /fiscal_nature,fiscal_nature_confirmed_at/);
  // Détection seulement explicite et jamais après confirmation de la nature.
  assert.match(business, /b\.autoFiscalDetect===true&&b\.fiscalNatureConfirmed!==true/);
  assert.doesNotMatch(business, /b\.autoFiscalDetect!==false\)\{\s*\n\s*await query\('update activities set urssaf_rate=\$1/);
  const migration = read('backend/migrations/136_activity_fiscal_nature.sql');
  assert.match(migration, /add column if not exists fiscal_nature varchar\(30\)/);
  assert.match(migration, /add column if not exists fiscal_nature_confirmed_at timestamptz/);
  assert.doesNotMatch(migration, /update activities|delete|drop/i);
  // Taux validés inchangés dans le seed métier.
  const profile = read('backend/src/services/business-profile.ts');
  assert.match(profile, /urssafRate: 21\.98/);
  assert.match(profile, /urssafRate: 25\.8/);
});

test('point 8 — conversion devis sans envoi implicite, envoi séparé explicite', () => {
  const docs = read('assets/js/pages/dash/docs.js');
  assert.match(docs, /api\.convertQuote\(q\.id,false,/);
  assert.doesNotMatch(docs, /convertQuote\(q\.id,true|Créer et envoyer/);
  assert.match(docs, /label:'Créer la facture'/);
  assert.match(docs, /créée — non envoyée au client/);
  assert.match(docs, /Envoyer au client/);
  const api = read('assets/js/core/api.js');
  assert.match(api, /convertQuote:\(id,sendEmail=false/);
  const business = read('backend/src/routes/business.ts');
  assert.match(business, /b\.sendEmail===true\?await emailDocument/);
  assert.doesNotMatch(business, /b\.sendEmail!==false\?await emailDocument/);
});

test('point 8 — confirmations ciblées : suppression, réglé, relance', () => {
  const docs = read('assets/js/pages/dash/docs.js');
  assert.match(docs, /confirmDelete\(`Supprimer définitivement/);
  assert.match(docs, /title:'Confirmer le règlement \?'/);
  assert.match(docs, /confirmLabel:'Oui, enregistrer le paiement'/);
  assert.match(docs, /title:'Envoyer une relance \?'/);
  assert.match(docs, /b\.dataset\.busy/);
});

test('point 10 — mention CIBS dans le détail du document, snapshot prioritaire', () => {
  const docs = read('assets/js/pages/dash/docs.js');
  assert.match(docs, /mentions_snapshot/);
  assert.match(docs, /TVA non applicable, art\. L\. 233-3 du CIBS/);
  assert.match(docs, /fiscal-mention/);
  // Source fiscale unique côté serveur, inchangée.
  const mentions = read('backend/src/services/mentions.ts');
  assert.match(mentions, /VAT_FRANCHISE_NOTICE = 'TVA non applicable, art\. L\. 233-3 du CIBS'/);
});
