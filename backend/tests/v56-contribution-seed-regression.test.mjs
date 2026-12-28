import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');

test('migration 135 — répare uniquement les signatures exactes du seed 131', () => {
  const sql = read('../migrations/135_reconcile_seeded_contribution_rates.sql');
  assert.match(sql, /act\.code='easyfixit'/);
  assert.match(sql, /act\.code='easyweb'/);
  assert.match(sql, /act\.urssaf_rate=21\.2/);
  assert.match(sql, /source='référentiel micro 2026'/);
  assert.match(sql, /count\(\*\).*\)=3/s);
  assert.match(sql, /count\(\*\).*\)=2/s);
  assert.match(sql, /urssaf_rate=21\.98/);
  assert.match(sql, /urssaf_rate=25\.8/);
  assert.match(sql, /then 25\.6/);
  assert.match(sql, /then 0\.2/);
  assert.doesNotMatch(sql, /delete\s+from\s+(activities|activity_contributions)/i);
  assert.doesNotMatch(sql, /update\s+quotes|update\s+invoices/i);
});

test('bootstrap — conserve un taux d’activité déjà enregistré', () => {
  const source = read('../src/services/business-profile.ts');
  assert.match(source, /urssaf_rate=coalesce\(activities\.urssaf_rate,excluded\.urssaf_rate\)/);
  assert.match(source, /urssafRate: 21\.98/);
  assert.match(source, /urssafRate: 25\.8/);
});
