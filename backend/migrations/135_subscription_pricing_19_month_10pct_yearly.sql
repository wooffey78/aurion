-- Aurion 15.6.1 — nouvelle grille commerciale validée le 16 décembre 2026.
-- 19,00 € TTC par mois ; 205,20 € TTC par an (10 % de remise sur 12 mensualités).
-- BILLING_VAT_RATE_BPS est actuellement configuré à 0 : le montant enregistré
-- dans price_ht_cents est donc égal au TTC calculé. Les anciennes migrations
-- (053/072) restent inchangées afin de préserver l'historique des déploiements.
-- Cette migration ne modifie ni les abonnements déjà payés, ni les factures,
-- ni les demandes de paiement / sessions Stripe déjà créées.
update plans
set price_ht_cents = case code
  when 'monthly' then 1900
  when 'yearly' then 20520
  else price_ht_cents
end
where code in ('monthly','yearly');
