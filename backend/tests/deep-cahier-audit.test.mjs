import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('deep: onboarding preserves manual fields and falls back to legal-form detection', () => {
  const s = read('assets/js/pages/onboarding.js');
  // D4 (15.4.0) : forme juridique issue du code INSEE du registre ; propositions champ par champ, saisie manuelle jamais écrasée.
  assert.match(s, /renderProposals\(box,buildProposals\(current\(\),r\.company\),apply\)/);
  assert.match(s, /field\('ob-custom','Activité précise'/);
  assert.match(read('assets/js/core/company-detect.js'), /Les valeurs déjà saisies ne sont jamais remplacées sans votre accord/);
});

test('deep: settings fiscal auto-fill respects manual VAT/social edits', () => {
  const s = read('assets/js/pages/dash/settings.js');
  assert.match(s, /dataset\.autoValue/);
  assert.match(s, /vatInput\?\.addEventListener\(['"]input['"]/);
  assert.match(s, /socialInput\?\.addEventListener\(['"]input['"]/);
  assert.match(s, /\(!vatInput\.value\|\|vatInput\.dataset\.autoValue===vatInput\.value\)/);
  assert.match(s, /\(!socialInput\.value\|\|socialInput\.dataset\.autoValue===socialInput\.value\)/);
});

test('deep: backend activity updates preserve previously manual fiscal fields', () => {
  const s = read('backend/src/routes/business.ts');
  assert.match(s, /const keepManualSocial=b\.urssafRate!==undefined;/);
  assert.match(s, /const keepManualVat=b\.vatRate!==undefined;/);
  assert.match(s, /social_auto_detected=\$6,vat_auto_detected=\$7/);
});

test('deep: quote item catalog price is constrained to the quote activity', () => {
  const s = read('backend/src/routes/business.ts');
  assert.match(s, /select id,sale_coefficient_percent,selling_price,photo_key from parts where id=\$1 and organization_id=\$2 and activity_id=\$3/);
  assert.match(s, /async function saveItems\(executor:SqlExecutor,quoteId:string,org:string,activityId:string/);
});

test('deep: organization GET is read-only and PATCH syncs supplied identity', () => {
  const s = read('backend/src/routes/organizations.ts');
  const getPos = s.indexOf('app.get("/organization"');
  const patchPos = s.indexOf('app.patch("/organization"', getPos);
  assert.ok(getPos >= 0 && patchPos > getPos);
  assert.doesNotMatch(s.slice(getPos, patchPos), /syncPrimaryActivityFromOrganization/);
  assert.match(s.slice(patchPos), /if \(identitySupplied\) await syncPrimaryActivityFromOrganization\(request\.auth!\.organizationId, \{ forceIdentity: true \}\);/);
});

test('deep: document renderer propagates custom activity precisely', () => {
  const s = read('backend/src/services/document-renderer.ts');
  assert.match(s, /company_custom_activity/);
  // V2 — la valeur reste déduite de l'activité personnalisée puis nettoyée des artefacts
  // « null » avant tout rendu : le contrat vérifie les deux étapes.
  assert.match(s, /effectiveCompanyActivity\s*=\s*cleanText\(x\.company_custom_activity/);
  assert.match(s, /COMPANY_ACTIVITY:\s*cleanText\(effectiveCompanyActivity\)/);
});

test('deep: catalog-driven quote state survives drafts and rejects cross-activity catalog parts', () => {
  const quote = read('assets/js/pages/dash/quote.js');
  const business = read('backend/src/routes/business.ts');
  assert.match(quote, /catalogPricing\s*=.*q\?\(\(q\.catalogPricing\?\?q\.catalog_pricing\)!==false\):true/);
  assert.match(quote, /catalogPricing:catalogPricing/);
  assert.match(quote, /catalogPricing,.*finalPriceTtc/);
  assert.match(quote, /catalogPricing=manualTtc\?false:Boolean\(detectedService\)/); // lot 1 : TTC manuel jamais écrasé
  assert.match(business, /if\(item\.partId&&!part\)\{[\s\S]*throw new AurionError\('INVALID_INPUT'/);
  assert.match(business, /let catalogPricing=resolved\.catalogPricing;/); // lot 1 : résolution PATCH/manuel
  assert.match(business, /q\.catalog_pricing as \"catalogPricing\"/);
  assert.match(business, /from interventions where organization_id=\$1 and activity_id=\$2/);
  assert.match(business, /app\.get\('\/activities'.*syncPrimaryActivityFromOrganization/s);
  assert.match(business, /lower\(trim\(name\)\)=lower\(trim\(\$3\)\) limit 1/);
});
