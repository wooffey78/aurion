import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('la conversion devis-facture crée sans envoi implicite (lot 3, point 8)', () => {
  const docs = read('../../assets/js/pages/dash/docs.js');
  assert.match(docs, /api\.convertQuote\(q\.id,false,/);
  assert.match(docs, /créée — non envoyée au client/);
  assert.doesNotMatch(docs, /emailToast\(r\.emailStatus|Créer et envoyer/);
  assert.doesNotMatch(docs, /Facture \$\{r\.number\} créée et envoyée/);
  const business = read('../src/routes/business.ts');
  // 15.4.51 (PROMPT B3) : la réponse peut porter `integrityRecorded` en supplément (maillon de
  // chaîne d'intégrité écrit après émission, échec signalé sans invalider la conversion).
  assert.match(business, /return \{number:converted\.number,emailStatus(,integrityRecorded)?\}/);
});

test('les confirmations de la modale distinguent le message de succès fourni et la file hors ligne', () => {
  const core = read('../../assets/js/pages/dash/core.js');
  assert.match(core, /done='Enregistré'/);
  assert.match(core, /__offlineQueued\s*\?[^:]+:\s*done/);
  assert.match(core, /envoi par e-mail confirmé/i);
});

test('l’envoi de PDF annonce le bon statut après confirmation de l’API', () => {
  const docs = read('../../assets/js/pages/dash/docs.js');
  assert.match(docs, /done:'E-mail envoyé avec la pièce jointe\.'/);
});
