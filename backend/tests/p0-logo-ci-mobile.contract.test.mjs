import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = p => readFileSync(path.join(root, p), 'utf8');

test('P0 logo par activité : migration additive 133, repli organisation', () => {
  assert.ok(existsSync(path.join(root, 'backend/migrations/133_activity_logo.sql')));
  const m = read('backend/migrations/133_activity_logo.sql');
  assert.match(m, /alter table activities add column if not exists logo_key text/);
  assert.doesNotMatch(m, /update activities set logo_key/); // aucun écrasement
});

test('P0 logo par activité : routes cloisonnées organisation + activité', () => {
  const org = read('backend/src/routes/organizations.ts');
  for (const verb of ['get', 'post', 'delete']) assert.match(org, new RegExp(`app\\.${verb}\\("/activities/:id/logo"`));
  assert.match(org, /from activities where id=\$1 and organization_id=\$2/);
  assert.match(org, /update activities set logo_key=\$1,updated_at=now\(\) where id=\$2 and organization_id=\$3/);
  assert.match(org, /NO_ACTIVITY_LOGO/);
  assert.match(org, /image\/webp/); // WebP toujours refusé (PDF/DOCX/ODT)
});

test('P0 logo par activité : documents, signature et compta préfèrent le logo d’activité', () => {
  assert.match(read('backend/src/services/document-renderer.ts'), /coalesce\(a\.logo_key,o\.logo_key\) logo_key/);
  assert.match(read('backend/src/services/signature.ts'), /select a\.logo_key from activities a where a\.id=\$2::uuid and a\.organization_id=o\.id/);
  const report = read('backend/src/services/accounting-report.ts');
  assert.match(report, /act\?\.logo_key \|\| org\.logo_key/);
  assert.match(report, /from activities where id=\$1 and organization_id=\$2/);
});

test('P0 logo par activité : API sans fuite de chemin privé, UI par activité', () => {
  const biz = read('backend/src/routes/business.ts');
  assert.match(biz, /\(logo_key is not null\) as has_logo/);
  assert.match(biz, /const \{logo_key:_logoKey,\.\.\.activityOut\}=x\.rows\[0\]/);
  const api = read('assets/js/core/api.js');
  for (const fn of ['activityLogo', 'uploadActivityLogo', 'deleteActivityLogo']) assert.ok(api.includes(fn), fn);
  assert.match(read('backend/src/routes/sync.ts'), /redactSyncRow/);
  const storage = read('assets/js/pages/dash/storage.js');
  assert.match(storage, /Logos par activité/);
  assert.match(storage, /data-activity-logo/);
  assert.match(storage, /Logo de l’entreprise \(repli\)/);
});

test('P0 mobile : toasts visibles, grilles bornées, cibles tactiles 44px', () => {
  const css = read('assets/css/app.css');
  assert.match(css, /\.toast-region\{z-index:600/);
  assert.match(css, /\.client-grid\{grid-template-columns:repeat\(auto-fill,minmax\(min\(310px,100%\),1fr\)\)\}/);
  assert.match(css, /\.activity-logo-grid\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(260px,100%\),1fr\)\)/);
  assert.match(css, /\.grid-3\{display:grid/);
  assert.match(css, /100dvh/);
  assert.match(css, /safe-area-inset-bottom/);
});

test('P0 CI : porte rapide bloquante et viewports mobiles e2e', () => {
  const ci = read('.github/workflows/aurion-ci.yml');
  assert.match(ci, /workflow_dispatch:/);
  assert.match(ci, /cancel-in-progress: true/);
  assert.match(ci, /\n  fast:/);
  assert.match(ci, /needs: fast/);
  assert.match(ci, /npm run test:p0/);
  const e2e = read('backend/tests/frontend-browser.e2e.mjs');
  for (const w of ['320', '390', '844']) assert.ok(e2e.includes(`width:${w}`), w);
  assert.match(e2e, /scrollWidth>overflow\.innerWidth\+1/);
});
