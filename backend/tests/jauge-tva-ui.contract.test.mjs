import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

test('jauge TVA affichée : comptabilité charge /fiscal-calendar et rend vatGauge', () => {
  const dashboard = read('assets/js/pages/dashboard.js');
  assert.match(dashboard, /fiscalCalendar:\(\)=>api\.fiscalCalendar/);
  assert.match(dashboard, /accounting:\['accounting','treasury','fiscalCalendar'/);
  const other = read('assets/js/pages/dash/other.js');
  assert.match(other, /vatGaugePanel\(S\.fiscalCalendar\?\.vatGauge\)/);
  assert.match(other, /data-vat-gauge/);
  assert.match(other, /<meter class="vat-gauge-bar"/);
  assert.doesNotMatch(other, / style=/);
  assert.match(other, /Alerte 80 %/);
  assert.match(other, /Jauge indisponible/);
  const css = read('assets/css/app.css');
  for (const state of ['orange', 'rouge', 'rouge_vif']) assert.match(css, new RegExp(`data-vat-state="${state}"`));
});
