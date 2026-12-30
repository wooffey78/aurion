import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const routes = readFileSync(new URL('backend/src/routes/business.ts', root), 'utf8');
const accounting = readFileSync(new URL('backend/src/services/accounting.ts', root), 'utf8');
const summary = routes.slice(routes.indexOf("app.get('/dashboard/summary'"), routes.indexOf("app.get('/accounting/summary'"));

test('dashboard summary executes independent reads concurrently without changing response fields', () => {
  assert.match(summary, /const \[aid,t\]=await Promise\.all\(/);
  assert.match(summary, /const \[u,f,r4,historicalResult,warrResult,appointmentsResult,subResult,yearAccounting,freeAccessResult,cashForecast,upcomingAppointmentsResult,cashMonthResult\]=await Promise\.all\(/);
  assert.match(summary, /monthlyAccounting\(org,aid,accountingYear\)/);
  assert.doesNotMatch(summary, /const yearAccounting=await monthlyAccounting/);
  assert.match(summary, /documentForecastEntries\(org,aid\)/);
  assert.match(summary, /freeAccessResult/);
  assert.match(summary, /p\.amount::numeric amount_ttc/);
  // Lot 1 — encaissé = paiements datés prouvés uniquement : aucun fallback
  // « facture payée sans ligne » (amount_paid) dans le résumé.
  assert.doesNotMatch(summary, /not exists\(select 1 from invoice_payments p2 where p2\.quote_id=q\.id\)/);
  assert.match(summary, /paiements datés prouvés uniquement/);
  assert.match(summary, /paymentsTtcMonth:roundToCent\(cashMonthResult\.rows\[0\]\?\.payments_ttc\)/);
  assert.match(summary, /refundsTtcMonth:roundToCent\(cashMonthResult\.rows\[0\]\?\.refunds_ttc\)/);
  assert.match(summary, /r\.paid_at>=date_trunc\('month',current_timestamp\)/);
  for (const field of ['tickets:', 'unpaidCount:', 'unpaidTotal:', 'paymentsTtcMonth:', 'refundsTtcMonth:', 'forecastEntries:', 'fourthReminderCount:', 'upcomingAppointments:', 'forecast,', 'subscription:freeAccess?null:sub', 'warranty:', 'trialDaysLeft:freeAccess?0:trialDaysLeft,journal']) {
    assert.ok(summary.includes(field), `dashboard summary response contract must retain ${field}`);
  }
});

test('monthly accounting executes independent invoice, entry, expense, and refund queries concurrently', () => {
  // Notes de frais et remboursements émis sont des flux indépendants, exécutés ensemble.
  // Lot 1 — la requête legacy non rapproché rejoint le même Promise.all.
  assert.match(accounting, /const \[inv,ent,exp,refunds,issued,legacy\]=await Promise\.all\(\[query\(/);
  assert.match(accounting, /from expense_reports where organization_id=\$1 and activity_id=\$2/);
  assert.match(accounting, /from invoice_refunds r join quotes cn/);
  assert.match(accounting, /query\(\x60select to_char\(date_trunc\('month',entry_date\)/);
});
