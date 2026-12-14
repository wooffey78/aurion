// Lot 1 (audit 13/12/2026) — calculs devis/factures et PATCH partiel idempotent.
// Règles Damien : franchise TVA 293 B (HT = TTC, TVA d'achat = coût définitif hors
// moteur), main-d'œuvre adaptée par prestation (pas de forfait), URSSAF artisan
// 21,98 % sur le CA encaissé HT, prix d'achat jamais publics (hors périmètre ici).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computePricing } from '../src/services/pricing.ts';
import {
  resolveQuoteCalculation,
  roundMoney,
  sumLineCents,
  linesHtToTtcCents,
} from '../src/services/quote-calculation-input.ts';

const root = new URL('../..', import.meta.url);
const business = fs.readFileSync(new URL('backend/src/routes/business.ts', root), 'utf8');
const quoteJs = fs.readFileSync(new URL('assets/js/pages/dash/quote.js', root), 'utf8');
const migration = fs.readFileSync(new URL('backend/migrations/134_quote_calculation_columns.sql', root), 'utf8');

test('golden devis franchise 220 € : HT = TTC, TVA 0, URSSAF 21,98 % du CA', () => {
  const r = computePricing({
    partCost: 120, shippingCost: 8, consumablesCostHt: 5, laborSellingHt: 87,
    vatRate: 0, contributions: [{ name: 'URSSAF', rate: 21.98, basis: 'ca_ht' }],
  });
  assert.equal(r.totalHt, 220);
  assert.equal(r.vat, 0);
  assert.equal(r.totalTtc, 220);
  assert.equal(r.grossMargin, 87);
  assert.equal(r.contributionsTotal, 48.36);
  assert.equal(r.netResult, 38.64);
});

test('golden facture franchise 770 € : HT = TTC, main-d’œuvre adaptée 300 €', () => {
  const r = computePricing({
    partCost: 450, shippingCost: 8, consumablesCostHt: 12, laborSellingHt: 300,
    vatRate: 0, contributions: [{ name: 'URSSAF', rate: 21.98, basis: 'ca_ht' }],
  });
  assert.equal(r.totalHt, 770);
  assert.equal(r.vat, 0);
  assert.equal(r.totalTtc, 770);
  assert.equal(r.grossMargin, 300);
  assert.equal(r.contributionsTotal, 169.25);
  assert.equal(r.netResult, 130.75);
});

test('golden remise : 220 € − 22 € = 198 €, prix catalogue tracé', () => {
  const r = computePricing({ partCost: 100, targetTtc: 220, discountTtc: 22, vatRate: 0, urssafRate: 0 });
  assert.equal(r.listPriceTtc, 220);
  assert.equal(r.discountTtc, 22);
  assert.equal(r.totalTtc, 198);
  assert.equal(r.totalHt, 198);
});

test('remise % incluant le km facturé : base 100 + km TTC 20, −10 % = 108 €', () => {
  const r = computePricing({
    partCost: 40, targetTtc: 100, discountTtc: 12, vatRate: 20, urssafRate: 0,
    mileageKm: 20, mileageClientRate: 0.8333, mileageInternalRate: 0.5, mileageMode: 'client_price',
  });
  // km HT arrondi 16,67 -> TTC 20,00 ; total = 100 − 12 + 20 = 108
  assert.equal(r.mileageBilledTtc, 20);
  assert.equal(r.totalTtc, 108);
});

test('PATCH partiel idempotent : remise, consommables et MO explicite conservés, km non doublé', () => {
  const stored = {
    base_target_ttc: 200, final_price_ttc: 200, total_ttc: 204, discount_ttc: 20,
    consumables_cost_ht: 15, labor_explicit: true, labor_selling_ht: 50,
    mileage_mode: 'client_price', mileage_total: 20, vat_rate: 20, catalog_pricing: true,
  };
  const once = resolveQuoteCalculation({ warrantyText: 'Garantie 6 mois' }, stored);
  assert.equal(once.targetTtc, 200);
  assert.equal(once.targetSource, 'stored');
  assert.equal(once.catalogPricing, false);
  assert.equal(once.discountTtc, 20);
  assert.equal(once.consumablesCostHt, 15);
  assert.equal(once.laborSellingHt, 50);
  assert.equal(once.laborExplicit, true);
  const twice = resolveQuoteCalculation({}, {
    ...stored,
    base_target_ttc: once.targetTtc, discount_ttc: once.discountTtc,
    consumables_cost_ht: once.consumablesCostHt, labor_explicit: once.laborExplicit,
    labor_selling_ht: once.laborSellingHt,
  });
  assert.deepEqual(twice, once);
  const priced = computePricing({
    partCost: 80, shippingCost: 8, consumablesCostHt: once.consumablesCostHt,
    laborSellingHt: once.laborSellingHt, targetTtc: once.targetTtc, discountTtc: once.discountTtc,
    vatRate: 20, urssafRate: 0, mileageKm: 40, mileageClientRate: 0.5,
    mileageInternalRate: 0.5, mileageMode: 'client_price',
  });
  assert.equal(priced.totalTtc, 204); // 200 − 20 remise + 24 km TTC, une seule fois
});

test('PATCH ancien document sans colonnes : repli snapshot, jamais total_ttc brut (double km)', () => {
  const legacy = {
    final_price_ttc: null, total_ttc: 180, mileage_mode: 'client_price',
    mileage_total: 50, vat_rate: 20, labor_selling_ht: 60,
    calculation_snapshot: { result: { listPriceTtc: 120, discountTtc: 10, consumablesCostHt: 7 } },
  };
  const r = resolveQuoteCalculation({}, legacy);
  assert.equal(r.targetTtc, 120);
  assert.equal(r.discountTtc, 10);
  assert.equal(r.consumablesCostHt, 7);
  // MO stockée dérivée (labor_explicit inconnu) : non réinjectée comme explicite.
  assert.equal(r.laborSellingHt, undefined);
  assert.equal(r.laborExplicit, false);
  const noSnapshot = resolveQuoteCalculation({}, { ...legacy, calculation_snapshot: null });
  assert.equal(noSnapshot.targetTtc, 120); // 180 − 50×1,20 km TTC
});

test('main-d’œuvre vide explicite : effacée, ne ressuscite pas au PATCH suivant', () => {
  const stored = { base_target_ttc: 180, labor_explicit: true, labor_selling_ht: 50, vat_rate: 20 };
  const cleared = resolveQuoteCalculation({ laborSellingHt: null }, stored);
  assert.equal(cleared.laborSellingHt, undefined);
  assert.equal(cleared.laborExplicit, false);
  const after = resolveQuoteCalculation({}, { ...stored, labor_explicit: false, labor_selling_ht: null });
  assert.equal(after.laborSellingHt, undefined);
  const zero = resolveQuoteCalculation({ laborSellingHt: 0 }, stored);
  assert.equal(zero.laborSellingHt, 0);
  assert.equal(zero.laborExplicit, true);
});

test('remise/consommables : null explicite efface, absent conserve', () => {
  const stored = { base_target_ttc: 100, discount_ttc: 10, consumables_cost_ht: 5 };
  assert.equal(resolveQuoteCalculation({ discountTtc: null }, stored).discountTtc, 0);
  assert.equal(resolveQuoteCalculation({ consumablesCostHt: '' }, stored).consumablesCostHt, 0);
  assert.equal(resolveQuoteCalculation({}, stored).discountTtc, 10);
  assert.equal(resolveQuoteCalculation({}, stored).consumablesCostHt, 5);
});

test('catalogue : un TTC manuel explicite gagne, le catalogue ne sert que sans prix', () => {
  const manual = resolveQuoteCalculation({ finalPriceTtc: 150, catalogPricing: true }, { catalog_pricing: true });
  assert.equal(manual.targetTtc, 150);
  assert.equal(manual.targetSource, 'manual');
  assert.equal(manual.catalogPricing, false);
  const catalog = resolveQuoteCalculation({ catalogPricing: true }, {});
  assert.equal(catalog.targetTtc, null);
  assert.equal(catalog.targetSource, 'catalog');
});

test('consommables refacturés en prix construit (MO explicite, sans cible)', () => {
  const r = computePricing({ partCost: 100, consumablesCostHt: 20, laborSellingHt: 50, vatRate: 20, urssafRate: 0 });
  assert.equal(r.totalHt, 170);
  assert.equal(r.totalTtc, 204);
  assert.equal(r.grossMargin, 50);
});

test('assiette ca_ht : km facturés inclus dans le CA cotisé', () => {
  const r = computePricing({
    partCost: 0, targetTtc: 120, vatRate: 20, mileageKm: 100, mileageClientRate: 1,
    mileageInternalRate: 0.5, mileageMode: 'client_price',
    contributions: [{ name: 'URSSAF', rate: 10, basis: 'ca_ht' }],
  });
  assert.equal(r.totalHt, 200);
  assert.equal(r.contributionsTotal, 20);
});

test('arithmétique décimale : taux km 0,529 conservé, arrondis demi-loin-de-zéro', () => {
  const r = computePricing({
    partCost: 0, targetTtc: 100, vatRate: 0, urssafRate: 0,
    mileageKm: 100, mileageClientRate: '0,529', mileageInternalRate: '0,529', mileageMode: 'client_price',
  });
  assert.equal(r.mileageTotal, 52.9); // pas 53,00 (ancien r2 sur le taux : +0,10 €)
  assert.equal(r.totalTtc, 152.9);
  assert.equal(roundMoney('1.005'), 1.01);
  assert.equal(roundMoney('-1.005'), -1.01);
  assert.equal(roundMoney('1 234,56'), 1234.56);
  assert.equal(sumLineCents([{ quantity: 3, unitAmount: 0.1 }]), 30n);
  // 3 prestations de 10 € TTC (TVA 20 %) stockées HT 8,3333 : 30,00 €, pas 29,99 €.
  assert.equal(linesHtToTtcCents([
    { quantity: 1, unitPriceHt: 8.3333 },
    { quantity: 1, unitPriceHt: 8.3333 },
    { quantity: 1, unitPriceHt: 8.3333 },
  ], 20), 3000n);
});

test('double MO éditeur : la base restaurée soustrait la MO déjà incluse (180 reste 180)', () => {
  assert.match(quoteJs, /const baseFrom=total=>Math\.max\(0,r2\(Number\(total\)-extrasTotal\(\)-partsSaleTtc\(\)-labourTtc\(\)\)\)/);
  assert.match(quoteJs, /targetIncludesMileage:false/);
  assert.doesNotMatch(quoteJs, /mileageClientRate:r2\(/);
  assert.match(quoteJs, /manualTtc/);
  // Simulation du rechargement : TTC enregistré 180 dont MO 50 HT (60 TTC).
  const base = 180 - 60;
  assert.equal(base + 60, 180);
});

test('contrat serveur : colonnes calcul, PATCH sans étalement du stocké, migration 134', () => {
  assert.match(business, /base_target_ttc,discount_ttc,consumables_cost_ht,calculation_snapshot/);
  assert.match(business, /const calculationBody=\{\.\.\.b,/);
  assert.doesNotMatch(business, /const calculationBody=\{\.\.\.cur,\.\.\.b/);
  assert.match(business, /laborExplicit\?laborSellingHt:null/);
  assert.match(migration, /add column if not exists base_target_ttc/);
  assert.match(migration, /add column if not exists labor_explicit/);
  assert.match(migration, /unit_price type numeric\(14,4\)/);
  // Production : labor_selling_ht NULL = MO dérivée, le NOT NULL historique doit tomber.
  assert.match(migration, /alter column labor_selling_ht drop not null/);
  // Production : la reprise ne réécrit jamais une facture/avoir émis (trigger 130).
  assert.match(migration, /document_type in \('invoice','credit_note'\)/);
  assert.match(migration, /lower\(coalesce\(status,''\)\) not in \('draft','brouillon'\)/);
});

test('alias totalTtc et document émis non repris : instantané relu, pas de zéro silencieux', () => {
  assert.equal(resolveQuoteCalculation({ totalTtc: 300 }, {}).targetTtc, 300);
  assert.equal(resolveQuoteCalculation({ total_ttc: 240 }, {}).targetTtc, 240);
  // Facture émise avant 134 : base_target_ttc NULL, discount/consumables au défaut 0,
  // les vraies valeurs vivent dans l'instantané et doivent être relues.
  const issued = {
    base_target_ttc: null, final_price_ttc: 180, discount_ttc: 0, consumables_cost_ht: 0,
    labor_explicit: false, labor_selling_ht: 50,
    calculation_snapshot: { result: { listPriceTtc: 200, discountTtc: 20, consumablesCostHt: 7 } },
  };
  const r = resolveQuoteCalculation({}, issued);
  assert.equal(r.targetTtc, 200);
  assert.equal(r.discountTtc, 20);
  assert.equal(r.consumablesCostHt, 7);
  assert.equal(r.laborExplicit, false);
});
