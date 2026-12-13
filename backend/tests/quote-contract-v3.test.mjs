import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../..', import.meta.url);
const route = fs.readFileSync(new URL('backend/src/routes/business.ts', root), 'utf8');
const quote = fs.readFileSync(new URL('assets/js/pages/dash/quote.js', root), 'utf8');
const pricingSrc = fs.readFileSync(new URL('assets/js/core/pricing.js', root), 'utf8');
const vm = await import('node:vm');
const context = { Math, Number, Error, console };
vm.createContext(context);
vm.runInContext(pricingSrc.replace('export function computePricing','function computePricing')+'\nthis.computePricing=computePricing;', context);
const pricing = context.computePricing;

test('contrat métier v3 — kilométrage déduit : TTC inchangé, marge réduite du coût interne',()=>{
  const r=pricing({partCost:50,mileageKm:100,mileageInternalRate:.5,mileageClientRate:1,vatRate:20,targetTtc:200,driver:'ttc',mileageMode:'margin',urssafRate:0});
  assert.equal(r.totalTtc,200);
  assert.equal(r.grossMargin,66.67);
});

test('contrat métier v3 — une facture issue d’un devis n’hérite pas de son envoi',()=>{
  const start=route.indexOf("app.post('/quotes/:id/invoice'");
  const end=route.indexOf("app.get('/invoices/:id/installments'",start);
  const conversion=route.slice(start,end);
  assert.ok(start>0&&end>start);
  assert.match(conversion,/document_type='invoice',status='issued'/);
  // Le devis a pu être envoyé : la facture, elle, doit repartir non envoyée.
  assert.match(conversion,/paid_at=null,sent_at=null/);
});

test('contrat métier v3 — kilométrage ajouté : TTC = base TTC + surcharge TTC, marge inchangée',()=>{
  const r=pricing({partCost:100,mileageKm:100,mileageInternalRate:.5,mileageClientRate:.5,vatRate:20,targetTtc:200,driver:'ttc',mileageMode:'client_price',urssafRate:0});
  assert.equal(r.totalTtc,260);
  assert.equal(r.grossMargin,66.67);
  assert.equal(r.baseTtc,200);
  assert.equal(r.mileageBilledTtc,60);
});

test('contrat persistant — final_price_ttc porte le TTC effectif, le prix avant remise reste dans l’instantané',()=>{
  const post=route.slice(route.indexOf("app.post('/quotes'"), route.indexOf("app.patch('/quotes/:id'"));
  const patch=route.slice(route.indexOf("app.patch('/quotes/:id'"), route.indexOf("app.delete('/quotes/:id'"));
  // P0 — final_price_ttc ne diverge plus de total_ttc quand une remise est appliquée.
  assert.match(post,/p\.totalTtc,p\.totalTtc/);
  assert.match(patch,/p\.totalTtc,p\.totalTtc/);
  assert.match(route,/listPriceTtc:p\.listPriceTtc/);
  assert.match(route,/discountTtc:p\.discountTtc/);
  assert.match(route,/baseTargetTtc:targetTtc/);
  assert.match(quote,/const savedBaseTtc=q=>/);
  assert.match(quote,/calculation_snapshot\?\.result\?\.baseTtc/);
  assert.match(quote,/const savedBaseTtc=q=>/);
});

test('édition partielle — les lignes déjà enregistrées sont rechargées avant recalcul',()=>{
  assert.match(route,/currentItems= b\.items===undefined/);
  // Bloc 8 (15.4.7) : les lignes rechargées portent aussi leur catégorie d'activité (alias camelCase).
  // Bloc 16 : alias camelCase QUOTÉS — l'ancien contrat (alias non quotés, mis en minuscules par
// PostgreSQL) écrasait silencieusement les prix enregistrés lors d'une édition partielle.
// 15.4.63 — les lignes rechargées portent aussi leur kind (partie/prestation complémentaire).
assert.match(route,/select label,quantity,unit_cost as "unitCost",unit_price as "unitPrice",part_id as "partId",sale_coefficient_percent as "saleCoefficientPercent",activity_category as "activityCategory",kind from quote_items/);
});
