import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeVatGauge } from '../dist/services/vat-gauge.js';

const one = ca => computeVatGauge(2027, [{ code: 'easyfixit', label: 'EasyFixit', collectedHt: ca }]).activities[0];

test('scénario 1 : 10 000 € vert, marges 27 500 / 31 250', () => {
  const r = one(10000);
  assert.equal(r.state, 'vert');
  assert.equal(r.marginBeforeBase, 27500);
  assert.equal(r.marginBeforeMajorated, 31250);
});

test('scénario 2 : 31 000 € orange, marges 6 500 / 10 250', () => {
  const r = one(31000);
  assert.equal(r.state, 'orange');
  assert.equal(r.marginBeforeBase, 6500);
  assert.equal(r.marginBeforeMajorated, 10250);
});

test('scénario 3 : 38 000 € rouge, marge majoré 3 250', () => {
  const r = one(38000);
  assert.equal(r.state, 'rouge');
  assert.equal(r.marginBeforeMajorated, 3250);
});

test('scénario 4 : 42 000 € rouge vif, seuil majoré dépassé', () => {
  const r = one(42000);
  assert.equal(r.state, 'rouge_vif');
  assert.ok(r.marginBeforeMajorated < 0);
});

test('scénario 5 : 20 000 + 20 000, total 40 000 face à 85 000', () => {
  const g = computeVatGauge(2027, [
    { code: 'easyfixit', label: 'EasyFixit', collectedHt: 20000 },
    { code: 'easyweb-dev', label: 'EasyWeb-Dev', collectedHt: 20000 },
  ]);
  assert.equal(g.activities.length, 2);
  assert.equal(g.total.collectedHt, 40000);
  assert.equal(g.total.baseThreshold, 85000);
  assert.equal(g.total.majoratedThreshold, 93500);
  assert.equal(g.total.marginBeforeBase, 45000);
  assert.match(g.source, /L\. 233-9 du CIBS/);
});
