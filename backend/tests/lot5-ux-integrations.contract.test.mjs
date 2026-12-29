// Lot 5 — UX et intégrations (cahier points 6, 9, 11, 12, 15, 16).
// Contrats statiques sur les sources : e-mail public par activité, signature
// (chargement/aperçu), tableau de bord, badges Tiime/Stripe selon l'état réel,
// complétude/messagerie/logos, version/horloge/formats fr-FR/responsive.
// Aucune migration : site_channels.contact_email existe déjà (127).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => readFileSync(join(root, p), 'utf8');

test('point 6 — e-mail public par activité, validé, scopé tenant, jamais écrasé au ré-amorçage', () => {
  const business = read('backend/src/routes/business.ts');
  assert.match(business, /publicEmail: z\.string\(\)\.trim\(\)\.max\(254\)/);
  assert.match(business, /normalizePublicEmail/);
  assert.match(business, /site_channels sc where sc\.activity_id=activities\.id and sc\.organization_id=\$1/);
  assert.match(business, /saveActivityPublicEmail\(r\.auth!\.organizationId,id,b\.publicEmail\)/);
  const profile = read('backend/src/services/business-profile.ts');
  // Ré-amorçage : l'e-mail seed n'est écrit qu'à la création du canal ; un
  // effacement volontaire (NULL) n'est jamais réinjecté par un coalesce.
  assert.doesNotMatch(profile, /contact_email=coalesce/);
  assert.match(profile, /existingChannel/);
  assert.match(profile, /where organization_id=\$1 and activity_id=\$2/);
  // Aucune réaffectation de canal par collision de code, ni canal fantôme :
  // recherche par (organization_id, activity_id), création en do nothing,
  // effacement sans canal existant = aucune écriture.
  for (const src of [business, read('backend/src/routes/settings.ts')]) {
    assert.doesNotMatch(src, /on conflict\(organization_id,code\) do update set activity_id/);
    assert.match(src, /from site_channels where organization_id=\$1 and activity_id=\$2/);
    assert.match(src, /on conflict\(organization_id,code\) do nothing/);
  }
  assert.match(business, /if \(email === null\) return; \/\/ effacement sans canal existant/);
  // PATCH : propriété (404) avant validation publicEmail (400).
  const patch = business.slice(business.indexOf("app.patch('/activities/:id'"));
  assert.ok(patch.indexOf('owned') < patch.indexOf('normalizePublicEmail'), '404 avant 400');
  const settings = read('assets/js/pages/dash/settings.js');
  assert.match(settings, /E-mail public de l’activité/);
  assert.match(settings, /Distincte de l’e-mail de connexion et de l’adresse d’envoi SMTP/);
  // Front : vide sans adresse préalable = champ omis ; vide après adresse = '' explicite.
  assert.doesNotMatch(settings, /publicEmail:value\('publicEmail'\)/);
  assert.match(settings, /publicEmail:publicEmailValue\|\|\(a\.public_email\?'':undefined\)/);
  assert.match(settings, /activityBody\(modal,a\)/);
});

test('point 9 — signature : chargement bloquant, pas de valeur fictive, aperçu persisté, e-mail public', () => {
  const settings = read('assets/js/pages/dash/settings.js');
  assert.doesNotMatch(settings, /F\('signature-website','Site web','https:\/\/exemple\.fr'\)/);
  assert.match(settings, /<fieldset id="signature-fieldset" disabled>/);
  assert.match(settings, /Chargement de la signature…<\/pre>/);
  assert.match(settings, /signatureDirty/);
  assert.match(settings, /signature-public-email/);
  const signature = read('backend/src/services/signature.ts');
  assert.match(signature, /publicEmail\?: string/);
  assert.match(signature, /loadSignature\(orgId: string, activityId\?: string \| null\)/);
  assert.match(signature, /sc\.contact_email from site_channels/);
  // Choix par défaut : jamais un canal fantôme (e-mail null/vide filtré), et
  // l'e-mail d'activité n'est pas figé dans le texte stocké de la signature.
  assert.match(signature, /sc\.contact_email is not null and btrim\(sc\.contact_email\)<>''/);
  assert.match(signature, /const stored = \{ \.\.\.normalized, publicEmail: '' \}/);
  const route = read('backend/src/routes/settings.ts');
  assert.match(route, /publicEmail: short\(254\)/);
});

test('point 11 — prévisions entières, libellés selon régime, bascule non dupliquée', () => {
  const other = read('assets/js/pages/dash/other.js');
  assert.match(other, /Math\.round\(Number\(period\.repairs\|\|0\)\)/);
  assert.doesNotMatch(other, /period\.repairs\|\|0\)\.toLocaleString\('fr-FR',\{maximumFractionDigits:1\}\)/);
  assert.match(other, /franchise en base, sans TVA facturée/);
  assert.match(other, /Entrées estimées \(TTC\)/); // régime standard inchangé
  assert.match(other, /data-horizon-toggle\]:not\(\[data-bound\]\)/);
  // Bascule reliée après chaque injection async (accueil + trésorerie).
  assert.match(other, /function bindHorizonToggle\(root=document\)/);
  assert.match(other, /bindHorizonToggle\(forecastRoot\)/);
  assert.match(other, /bindHorizonToggle\(root\);bindForecastFixedCosts\(root,'treasury'/);
  assert.match(other, /Encaissé ce mois \(franchise en base\)/);
});

test('point 12 — aucun badge Tiime/Stripe inconditionnel, rôles distingués', () => {
  const index = read('index.html');
  assert.doesNotMatch(index, /tiime\.fr/);
  assert.doesNotMatch(index, /stripe\.com/);
  assert.match(index, /état visible dans Paramètres, selon vos connexions/);
  const settings = read('assets/js/pages/dash/settings.js');
  assert.match(settings, /uniquement le paiement de l’abonnement Aurion — pas l’encaissement de vos factures clients/);
  assert.match(settings, /Tiime<\/b> \(facturation électronique\) n’est actif que si sa connexion est configurée et vérifiée/);
});

test('point 15 — complétude légale honnête, messagerie distinguée, logos par activité', () => {
  const settings = read('assets/js/pages/dash/settings.js');
  assert.match(settings, /LEGAL_REQUIRED_FIELDS/);
  assert.doesNotMatch(settings, /const fields=\['name','siret','siren','legal_form','address','postal_code','city','website'\]/);
  assert.match(settings, /non renseigné : /);
  assert.match(settings, /mot de passe d’application<\/b> remplace/);
  assert.match(settings, /OAuth Google<\/b> connecte Google Agenda/);
  const storage = read('assets/js/pages/dash/storage.js');
  assert.match(storage, /showFallback/);
  assert.match(storage, /Logo de l’entreprise \(repli\)/);
});

test('point 16 — version visible, horloge avec séparateur, formats fr-FR, responsive', () => {
  const index = read('index.html');
  assert.match(index, /Aurion 15\.6\.0 · build 15\.6\.0-r1/);
  const ui = read('assets/js/core/ui.js');
  assert.match(ui, /Intl\.NumberFormat\('fr-FR',\{style:'currency',currency:'EUR'/);
  assert.match(ui, /export function formatPercent/);
  assert.match(ui, /clock-sec">:\$\{ss\}/);
  // Convention monétaire fr-FR vérifiée sur les valeurs du cahier.
  const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  assert.match(eur.format(0), /0,00/);
  assert.match(eur.format(130), /130,00/);
  assert.match(eur.format(1234.56), /1\s234,56/);
  const css = read('assets/css/app.css');
  assert.match(css, /@media\(max-width:360px\)\{\.settings-nav\{grid-template-columns:1fr\}\}/);
  assert.match(css, /\.settings-nav button\{white-space:normal/);
});
