-- 137 — Lot 6 (sécurité/conformité P1, cahier §4.18) : comblement des trous RLS
-- postérieurs à l'harmonisation 101. Numéro 137 : 135 réservée au lot 0
-- (cotisations, PR #54) et 136 déjà utilisée par le lot 3 (PR #57) —
-- renumérotation signalée en revue pour éviter toute collision de migration.
--
-- Constat (lecture statique, main aa2e923) : migrate.ts accorde au rôle runtime
-- SELECT/INSERT/UPDATE/DELETE sur TOUTES les tables du schéma public. Sans RLS,
-- ce grant suffit donc à lire/écrire entre tenants ou hors périmètre :
--   * email_outbox (123) porte organization_id, recipient, subject et message,
--     mais n'avait ni RLS ni politique tenant_isolation ;
--   * profile_service_library (117) créait sa politique de lecture mais
--     n'activait jamais la RLS : la politique était sans effet et l'écriture
--     runtime restait possible, contrairement à l'intention documentée en 117 ;
--   * platform_tiime_config (122) contient api_secret/webhook_secret (chiffrés
--     au repos par l'application) sans RLS, alors qu'elle n'est accédée que par
--     le pool d'administration journalisé (routes/admin.ts, adminQuery) ;
--   * account_deletion_audit (089) contient email_hash/opérateur sans RLS,
--     alors qu'elle n'est accédée que par le pool d'administration
--     (services/account-deletion.ts, adminQuery/adminTransaction) ;
--   * platform_admin_allowlist (127) était modifiable par le rôle runtime :
--     un runtime compromis pouvait s'ajouter à la liste des administrateurs.
--     La lecture doit rester possible (fonction de garde du trigger 127,
--     exécutée par l'appelant) ; seule l'écriture est réservée à aurion_admin.
--
-- Migration additive et idempotente : aucune donnée n'est modifiée ni supprimée,
-- aucun document émis n'est réécrit. RLS ENABLE sans FORCE, comme 074 : le repli
-- mono-instance documenté dans db.ts (propriétaire des tables, pool admin absent)
-- conserve son comportement ; en installation provisionnée (rôles séparés),
-- les politiques ci-dessous s'appliquent pleinement.
-- Retour arrière : désactiver la RLS / supprimer les politiques de ce fichier
-- (aucune donnée à restaurer), puis retirer la migration du journal selon la
-- procédure de revue — jamais en production sans sauvegarde préalable.

-- 1) Table métier tenant : même politique que 074/101 (échec fermé sans contexte).
alter table public.email_outbox enable row level security;
drop policy if exists tenant_isolation on public.email_outbox;
create policy tenant_isolation on public.email_outbox
  using (organization_id = aurion_tenant_org() or pg_has_role(current_user, 'aurion_admin', 'member'))
  with check (organization_id = aurion_tenant_org() or pg_has_role(current_user, 'aurion_admin', 'member'));

-- 2) Référentiel global : activer réellement la RLS voulue par 117
--    (lecture runtime, aucune politique d'écriture runtime).
alter table public.profile_service_library enable row level security;
drop policy if exists profile_service_library_read on public.profile_service_library;
create policy profile_service_library_read on public.profile_service_library
  for select to aurion_runtime using (true);

-- 3) Tables plateforme sensibles : accès réservé au rôle d'administration
--    (pool journalisé). Aucune politique tenant : un contexte d'organisation
--    ne donne aucun droit sur ces tables.
alter table public.platform_tiime_config enable row level security;
drop policy if exists platform_admin_only on public.platform_tiime_config;
create policy platform_admin_only on public.platform_tiime_config
  using (pg_has_role(current_user, 'aurion_admin', 'member'))
  with check (pg_has_role(current_user, 'aurion_admin', 'member'));

alter table public.account_deletion_audit enable row level security;
drop policy if exists platform_admin_only on public.account_deletion_audit;
create policy platform_admin_only on public.account_deletion_audit
  using (pg_has_role(current_user, 'aurion_admin', 'member'))
  with check (pg_has_role(current_user, 'aurion_admin', 'member'));

-- 4) Liste d'autorisation administrateur : lecture libre (garde du trigger 127),
--    écriture réservée à aurion_admin. Les politiques permissives se combinent
--    en OU : le SELECT passe par allowlist_read, INSERT/UPDATE/DELETE exigent
--    allowlist_admin_write.
alter table public.platform_admin_allowlist enable row level security;
drop policy if exists allowlist_read on public.platform_admin_allowlist;
create policy allowlist_read on public.platform_admin_allowlist
  for select using (true);
drop policy if exists allowlist_admin_write on public.platform_admin_allowlist;
create policy allowlist_admin_write on public.platform_admin_allowlist
  for all
  using (pg_has_role(current_user, 'aurion_admin', 'member'))
  with check (pg_has_role(current_user, 'aurion_admin', 'member'));
