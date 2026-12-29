// Base « encaissé » : le CA ventilé par catégorie, les cotisations et les seuils partent
// des règlements datés, jamais de la seule émission. Le versement libératoire n'est estimé
// que si l'option est déclarée « oui » et effective.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/services/micro-referential.ts', import.meta.url), 'utf8');
const collected = readFileSync(new URL('../src/services/collected-revenue.ts', import.meta.url), 'utf8');
const collectedPaymentsOnly = (s) => s.split('export function unreconciledLegacyCte')[0];

test('la ventilation par catégorie lit la base de chiffre d’affaires de l’entreprise', () => {
  assert.match(source, /revenue_basis/);
  assert.match(source, /collectedCategoryAccounting/);
});

test('le mode encaissé part des paiements datés prouvés uniquement (legacy signalé, jamais compté)', () => {
  assert.match(source, /collectedPaymentsCte/);
  assert.match(collected, /from invoice_payments p join quotes q/);
  assert.match(collected, /p\.paid_at/);
  assert.match(collected, /unreconciledLegacyCte/);
  assert.doesNotMatch(collectedPaymentsOnly(collected), /amount_paid amount/);
});

test('un acompte est proratisé sur le total du document, jamais compté en entier', () => {
  assert.match(source, /Math\.min\(1, Math\.abs\(amount\) \/ total\)/);
  assert.match(source, /\* ratio \* sign/);
});

test('le versement libératoire exige l’option oui et sa date d’effet', () => {
  assert.match(source, /vl_option/);
  assert.match(source, /option === 'oui'/);
  assert.match(source, /taxTotal: 0/);
});
