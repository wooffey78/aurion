-- Lot 1 (audit calculs 13/12/2026) : entrées de calcul des devis/factures en colonnes
-- explicites, pour un PATCH partiel idempotent (remise/consommables/main-d'œuvre ne
-- vivent plus uniquement dans calculation_snapshot, jamais relu par le PATCH).
-- base_target_ttc : prix TTC cible de BASE (avant remise, hors kilométrage facturé).
-- labor_explicit  : vrai seulement si la main-d'œuvre a été saisie explicitement ;
--                   labor_selling_ht vaut alors ce montant, sinon NULL (dérivée).
alter table quotes add column if not exists base_target_ttc numeric(14,2);
alter table quotes add column if not exists discount_ttc numeric(14,2) not null default 0;
alter table quotes add column if not exists consumables_cost_ht numeric(14,2) not null default 0;
alter table quotes add column if not exists labor_explicit boolean not null default false;

-- Reprise des documents existants depuis l'instantané de calcul quand il existe,
-- sinon depuis final_price_ttc (prix de base historique). La main-d'œuvre stockée
-- des anciens documents était dérivée : labor_explicit reste faux, elle sera
-- recalculée depuis le prix cible au lieu d'être comptée deux fois.
update quotes set
  base_target_ttc = coalesce(
    nullif(calculation_snapshot -> 'result' ->> 'listPriceTtc', '')::numeric,
    nullif(calculation_snapshot ->> 'baseTargetTtc', '')::numeric,
    final_price_ttc),
  discount_ttc = coalesce(nullif(calculation_snapshot -> 'result' ->> 'discountTtc', '')::numeric, 0),
  consumables_cost_ht = coalesce(nullif(calculation_snapshot -> 'result' ->> 'consumablesCostHt', '')::numeric, 0)
where base_target_ttc is null;

-- Précision des lignes : une prestation saisie TTC est stockée en HT reconstitué ;
-- à 2 décimales, 3 × 10 € TTC (TVA 20 %) devenaient 29,99 €. 4 décimales conservent
-- le HT exact (8,3333) et le TTC par ligne retombe sur le centime saisi.
alter table quote_items alter column unit_price type numeric(14,4);
alter table quote_items alter column unit_cost type numeric(14,4);
