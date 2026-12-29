-- Lot 3 (point 5) — nature d'activité BIC/BNC choisie et confirmée par l'utilisateur.
-- Additive et idempotente : aucune donnée existante modifiée, aucun taux recalculé
-- (EasyFixit BIC 21,98 % et EasyWeb-Dev BNC 25,8 % inchangés), franchise TVA intacte.
-- fiscal_nature : vente_bic | services_bic | services_bnc | services_bnc_cipav | specific
-- (codes du référentiel micro existant, migration 078). Vide = non renseigné.
alter table activities add column if not exists fiscal_nature varchar(30);
alter table activities add column if not exists fiscal_nature_confirmed_at timestamptz;
