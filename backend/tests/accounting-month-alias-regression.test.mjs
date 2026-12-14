import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/services/accounting.ts', import.meta.url), 'utf8');

test('monthlyAccounting returns the month as timezone-safe YYYY-MM-DD text', () => {
  // P0 — un Date local à minuit (fuseau CET) devenait le mois précédent en ISO/UTC.
  assert.match(source, /to_char\(date_trunc\('month',paid_at\),'YYYY-MM-DD'\) as "month"/);
  assert.match(source, /to_char\(date_trunc\('month',entry_date\),'YYYY-MM-DD'\) as "month"/);
  assert.match(source, /to_char\(date_trunc\('month',spent_on\),'YYYY-MM-DD'\) as "month"/);
  assert.doesNotMatch(source, /date_trunc\('month',(?:paid_at|entry_date|spent_on)\)::date/);
});

test('monthlyAccounting keeps the year filter parameterized and the output row contract stable', () => {
  assert.match(source, /date_trunc\('year',paid_at\)=make_date\(\$3,1,1\)/);
  assert.match(source, /date_trunc\('year',entry_date\)=make_date\(\$3,1,1\)/);
  assert.match(source, /interface MonthRow \{ month:string; revenueHt:number/);
  // Mois texte YYYY-MM-DD lu tel quel (pas de reconversion Date/UTC qui décale le mois),
  // et mois null guardé avant lecture (lot 2).
  assert.match(source, /if\(!r\.month\)continue/);
  assert.match(source, /String\(r\.month\)\.slice\(0,10\)/);
  assert.doesNotMatch(source, /r\.month\.toISOString\(\)/);
  assert.doesNotMatch(source, /new Date\(r\.month\)\.toISOString\(\)/);
});

test('PostgreSQL parses the quoted month alias in the integration environment', {
  skip: process.env.AURION_INTEGRATION_TESTS !== '1'
}, async () => {
  const { Client } = await import('pg');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query("SELECT date_trunc('month', CURRENT_DATE)::date AS \"month\"");
    assert.ok(result.rows[0].month instanceof Date || typeof result.rows[0].month === 'string');
  } finally {
    await client.end();
  }
});
