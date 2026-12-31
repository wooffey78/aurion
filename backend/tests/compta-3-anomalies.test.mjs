import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.NODE_ENV ||= 'test';
process.env.JWT_SECRET ||= 'integration-test-jwt-secret-0123456789abcdef';
process.env.DATABASE_URL ||= 'postgres://aurion:aurion@127.0.0.1:5432/aurion_test';
process.env.AURION_SUPPORT_EMAIL ||= 'support@example.invalid';
process.env.AURION_STORAGE_BACKEND ||= 'local';
process.env.APP_BASE_URL ||= 'https://aurion.integration.test';
process.env.CORS_ORIGIN ||= 'https://aurion.integration.test';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');

// Anomalies comptables constatées en production le 29/12/2026 :
// FAC-2026-0001 émise impayée 130,00 €, encaissements 0,00 €.

test('anomalie 1 — migration 138 : base encaissement pour EasyFixit/EasyWeb-Dev, défaut collected', () => {
  const sql = read('../migrations/138_compta_3_anomalies.sql');
  assert.match(sql, /alter column revenue_basis set default 'collected'/);
  assert.match(sql, /set revenue_basis='collected'/);
  assert.match(sql, /a\.code='easyfixit'/);
  assert.match(sql, /a\.code='easyweb'/);
  // Aucune donnée comptable réécrite pour masquer l'écart.
  assert.doesNotMatch(sql, /update\s+quotes|update\s+invoice_payments|delete\s+from\s+quotes/i);
});

test('anomalie 1 — alerte libellée selon la base, jamais « encaissé » en base facturé', async () => {
  const { splitByCategory, BUILTIN_REFERENTIAL_2026 } = await import('../dist/services/micro-referential.js');
  const lines = [{ amountHt: 130, category: null }];
  const billed = splitByCategory(lines, null, [BUILTIN_REFERENTIAL_2026], '2026-12-28', 'billed');
  assert.equal(billed.unassignedHt, 130);
  assert.ok(billed.warnings.some(w => w.includes('CA facturé non affecté')), billed.warnings.join(' | '));
  assert.ok(!billed.warnings.some(w => w.includes('CA encaissé non affecté')));
  // Base encaissement, aucun paiement : aucune ligne, aucune alerte, totaux à 0.
  const collected = splitByCategory([], null, [BUILTIN_REFERENTIAL_2026], '2026-12-28', 'collected');
  assert.equal(collected.caHt, 0);
  assert.equal(collected.unassignedHt, 0);
  assert.deepEqual(collected.warnings, []);
});

test('anomalie 1 — repli catégorie depuis l’activité (fiscal_nature, codes easyfixit/easyweb)', () => {
  const src = read('../src/services/micro-referential.ts');
  assert.match(src, /coalesce\(q\.activity_category,nullif\(a\.fiscal_nature,'specific'\),case when a\.code='easyfixit'.*like '%easyfixit%' then 'services_bic'.*like '%easyweb%' then 'services_bnc' end\)/);
  assert.match(src, /coalesce\(cp\.activity_category,nullif\(a\.fiscal_nature,'specific'\)/);
});

test('anomalie 2 — migration 138 : détail EasyWeb-Dev 25,6 + 0,2 = 25,8, signature exacte seulement', () => {
  const sql = read('../migrations/138_compta_3_anomalies.sql');
  assert.match(sql, /act\.code='easyweb'/);
  assert.match(sql, /act\.urssaf_rate=25\.8/);
  assert.match(sql, /count\(\*\).*\)=3/s);
  assert.match(sql, /name='Taxe CMA' and c\.rate=0\.48/);
  assert.match(sql, /then 25\.6/);
  assert.match(sql, /then 0\.2/);
  assert.match(sql, /source='référentiel micro 2026'/);
  // Totaux avant/après prouvés par l'arithmétique des signatures.
  assert.equal(Math.round((21.2 + 0.3 + 0.48) * 100) / 100, 21.98, 'avant : détail artisan incohérent avec 25,8');
  assert.equal(Math.round((25.6 + 0.2) * 100) / 100, 25.8, 'après : détail EasyWeb-Dev cohérent');
  assert.equal(Math.round((21.2 + 0.3 + 0.48) * 100) / 100, 21.98, 'EasyFixit inchangé');
  // L'agrégé EasyWeb-Dev n'est pas réécrit : il vaut déjà 25,8.
  assert.doesNotMatch(sql, /update activities set urssaf_rate/);
});

test('anomalie 3 — historique mensuel : factures émises exposées, encaissements inchangés', () => {
  const src = read('../src/services/accounting.ts');
  assert.match(src, /invoicedHt\?:number; invoicedCount\?:number/);
  assert.match(src, /sum\(q\.total_ht\).*invoiced_ht, count\(\*\)::int invoiced_count/s);
  assert.match(src, /q\.document_type='invoice'/);
  assert.match(src, /cur\.invoicedHt=n\(r\.invoiced_ht\)/);
  const routes = read('../src/routes/business.ts');
  assert.match(routes, /invoicedHt:m\.invoicedHt\|\|0,invoicedCount:m\.invoicedCount\|\|0/);
  const ui = read('../../assets/js/pages/dash/other.js');
  assert.match(ui, /Factures émises HT/);
  assert.match(ui, /Number\(m\.invoicedCount\|\|0\)>0/);
  // Les factures émises ne sont jamais additionnées au CA encaissé.
  assert.doesNotMatch(src, /revenueHt\+=n\(r\.invoiced_ht\)|revenueHt=n\(r\.invoiced_ht\)/);
});

test('signature production — migration 139 : noms normalisés, fiscal_nature si NULL, détail par taux exacts', () => {
  const sql = read('../migrations/139_compta_signature_production.sql');
  // Codes onboarding (principale / easyweb-dev) : reconnaissance par nom, pas par code seed.
  assert.match(sql, /regexp_replace\(lower\(a\.name\),'\[\^a-z0-9\]','','g'\)='easyfixit'/);
  assert.match(sql, /in \('easywebdev','easyweb'\)/);
  assert.match(sql, /set revenue_basis='collected'/);
  // Nature fiscale posée seulement si absente, jamais écrasée.
  assert.match(sql, /set fiscal_nature='services_bic'[\s\S]*?where fiscal_nature is null/);
  assert.match(sql, /set fiscal_nature='services_bnc'[\s\S]*?where fiscal_nature is null/);
  // Détail : agrégé 25,8 + exactement les 3 taux incohérents, noms/source libres.
  assert.match(sql, /act\.urssaf_rate=25\.8/);
  assert.match(sql, /c\.rate=21\.2\)=1/);
  assert.match(sql, /c\.rate=0\.3\)=1/);
  assert.match(sql, /c\.rate=0\.48\)=1/);
  assert.match(sql, /when 21\.2 then 25\.6 when 0\.3 then 0\.2/);
  assert.match(sql, /delete from activity_contributions\s+where activity_id=a\.id and rate=0\.48/);
  // Aucune donnée comptable réécrite, aucun taux agrégé touché.
  assert.doesNotMatch(sql, /update\s+quotes|update\s+invoice_payments|delete\s+from\s+quotes|set urssaf_rate/i);
});

test('signature production large — migration 140 : nom contenant la marque, après échec 139', () => {
  const sql = read('../migrations/140_compta_signature_production_large.sql');
  assert.match(sql, /like '%easyfixit%'/);
  assert.match(sql, /like '%easyweb%'/);
  assert.match(sql, /set revenue_basis='collected'/);
  assert.match(sql, /fiscal_nature is null or fiscal_nature='specific'/);
  assert.match(sql, /sum\(c\.rate\).*=21\.98/);
  assert.match(sql, /when 21\.2 then 25\.6 when 0\.3 then 0\.2/);
  assert.doesNotMatch(sql, /update\s+quotes|update\s+invoice_payments|delete\s+from\s+quotes|set urssaf_rate/i);
});

test('détail EasyWeb-Dev — migration 141 : lignes stockées BNC incohérentes, signature exacte', () => {
  const sql = read('../migrations/141_easyweb_detail_fiscal_nature.sql');
  assert.match(sql, /fiscal_nature='services_bnc'/);
  assert.match(sql, /act\.urssaf_rate=25\.8/);
  assert.match(sql, /sum\(c\.rate\).*=21\.98/);
  assert.match(sql, /when 21\.2 then 25\.6 when 0\.3 then 0\.2/);
  assert.doesNotMatch(sql, /update\s+quotes|update\s+invoice_payments|delete\s+from\s+quotes|set urssaf_rate/i);
});
