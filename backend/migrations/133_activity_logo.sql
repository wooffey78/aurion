-- 133 — Logo par activité (P0 multi-activités).
-- Chaque activité (ex. EasyFixit, EasyWeb-Dev) peut porter son propre logo,
-- utilisé sur ses devis/factures, sa signature e-mail et son export comptable.
-- NULL = repli sur le logo de l'organisation (organizations.logo_key),
-- donc aucun changement visible pour les comptes mono-activité existants.
-- La clé est un chemin de stockage privé, jamais exposée par l'API
-- (seul le booléen has_logo l'est).
alter table activities add column if not exists logo_key text;
comment on column activities.logo_key is 'Logo propre à l''activité (stockage privé) ; NULL = logo de l''organisation';
