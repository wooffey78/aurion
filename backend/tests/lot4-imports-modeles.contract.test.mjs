// Lot 4 du cahier Aurion (§13 imports JSON, §14 modèles DOCX/ODT) — contrats.
// §13 : diff champ par champ avant/après, statuts nouveau/identique/modifié/doublon,
// sauvegarde avant écrasement, confirmation explicite dédiée, validation schéma/version,
// aucun code exécutable, transaction atomique (aucun import partiel committé).
// §14 : statut du modèle explicite (fidèle ou substitution signalée) (fidèle / fallback natif signalé / natif), provenance
// par format, aperçu texte en plus de l'image, PDF de contrôle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const importRoute = read('../src/routes/data-import.ts');
const importPage = read('../../assets/js/pages/data-import.js');
const api = read('../../assets/js/core/api.js');
const renderer = read('../src/services/document-renderer.ts');
const documents = read('../src/routes/documents.ts');
const core = read('../../assets/js/pages/dash/core.js');
const other = read('../../assets/js/pages/dash/other.js');

test('lot4 §13 · preview : diff champ par champ, statuts et sauvegarde du lot', () => {
  assert.match(importRoute, /function fieldChanges\(/);
  assert.match(importRoute, /r\.fieldChanges=fieldChanges\(r\.existing,r\.data\|\|\{\}\)/);
  assert.match(importRoute, /r\.importStatus=r\.fieldChanges\.length\?'modified':'identical'/);
  assert.match(importRoute, /r\.importStatus='new'/);
  assert.match(importRoute, /r\.importStatus='duplicate-in-batch'/);
  assert.match(importRoute, /const summary=\{new:/);
  assert.match(importRoute, /schema:'aurion-import-backup'/);
  assert.match(importPage, /Diff champ par champ — avant \/ après/);
  assert.match(importPage, /Exporter la sauvegarde avant écrasement \(JSON\)/);
  assert.match(importPage, /data-import-confirm-overwrite/);
});

test('lot4 §13 · schéma/version validés, code exécutable refusé', () => {
  assert.match(importRoute, /export const IMPORT_SCHEMA_VERSION = 1/);
  assert.match(importRoute, /function validateJsonEnvelope\(/);
  assert.match(importRoute, /Version de schéma JSON non prise en charge/);
  assert.match(importRoute, /function hasExecutableContent\(/);
  assert.match(importRoute, /contenu exécutable détecté, fichier refusé/);
  assert.match(importRoute, /Number\(body\?\.schemaVersion\)!==IMPORT_SCHEMA_VERSION/);
});

test('lot4 §13 · écrasement jamais silencieux, transaction atomique', () => {
  assert.match(importRoute, /body\?\.confirmOverwrite!==true/);
  assert.match(importRoute, /body\?\.backupExported!==true&&body\?\.backupAcknowledged!==true/);
  assert.match(importRoute, /Mise à jour sans fiche cible identifiée : écrasement refusé/);
  assert.match(importRoute, /Deux mises à jour visent la même fiche/);
  // Plus de savepoint par élément : le premier échec annule tout le lot.
  assert.doesNotMatch(importRoute, /savepoint absorption_item/);
  assert.match(importRoute, /Import annulé, aucune fiche modifiée/);
  assert.match(importRoute, /await conn\.query\('commit'\)/);
  assert.match(api, /confirmOverwrite:options\.confirmOverwrite===true/);
  assert.match(importPage, /L’import est atomique : un échec annule tout le lot/);
});

test('lot4 §14 · statut modèle explicite, fallback natif jamais silencieux', () => {
  assert.match(renderer, /'custom-applied'/);
  assert.match(renderer, /'custom-native-fallback'/);
  assert.match(renderer, /templateApplied:templateStatus==='custom-applied'/);
  assert.doesNotMatch(renderer, /templateApplied:!!tpl/);
  assert.match(renderer, /formatSources/);
  assert.match(documents, /X-Aurion-Template-Status/);
  assert.match(documents, /X-Aurion-Template-Source/);
  assert.match(core, /x-aurion-template-status/);
  assert.match(core, /data-template-fallback/);
  assert.match(core, /votre modèle n’est pas appliqué à ce PDF/);
});

test('lot4 §14 · aperçu modèle avec texte et PDF de contrôle', () => {
  assert.match(other, /template-preview-text/);
  assert.match(other, /Aperçu texte du modèle natif/);
  assert.match(other, /aperçu PDF de contrôle/);
  assert.match(other, /data-template-preview/);
});
