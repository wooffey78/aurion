-- 127 — Administration unique, deux activités, demandes de devis du site public.
--
-- Règles :
--  * un seul compte administrateur : wooffey78mlj85@gmail.com. La liste d'autorisation
--    est en base, un déclencheur refuse toute autre ligne dans platform_admins, et les
--    lignes existantes non autorisées sont retirées. Le contrôle applicatif (isAdmin)
--    vérifie aussi l'adresse : le rôle seul ne suffit plus.
--  * base de chiffre d'affaires par entreprise : « billed » (facturé) ou « collected »
--    (encaissé). Damien Coulibaly est en encaissement : la valeur est posée par le
--    parcours d'initialisation, jamais déduite d'un autre champ.
--  * site public : canaux (un par activité), catalogue public (modèles et réparations)
--    et demandes de devis. Le prix d'achat fournisseur reste dans une colonne privée
--    (site_quote_requests.purchase_cost_cents) et n'est exposé par aucune API publique.
--
-- Migration additive et idempotente : aucune table existante n'est réécrite.

-- ------------------------------------------------------------------ administrateur unique
create table if not exists platform_admin_allowlist(
  email text primary key,
  note text,
  created_at timestamptz not null default now(),
  constraint platform_admin_allowlist_email_lower check (email = lower(email)),
  constraint platform_admin_allowlist_email_shape check (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);
insert into platform_admin_allowlist(email,note)
values ('wooffey78mlj85@gmail.com','Administrateur unique Aurion')
on conflict (email) do nothing;

create or replace function aurion_platform_admin_allowed(target uuid)
returns boolean language sql stable as $$
  select exists(
    select 1 from users u
    join platform_admin_allowlist a on a.email = lower(u.email)
    where u.id = target
  )
$$;

create or replace function aurion_guard_platform_admin()
returns trigger language plpgsql as $$
begin
  if not aurion_platform_admin_allowed(new.user_id) then
    raise exception 'ADMIN_NOT_ALLOWLISTED'
      using errcode = '42501',
            detail = 'Seule une adresse de platform_admin_allowlist peut être administrateur.';
  end if;
  return new;
end $$;

drop trigger if exists aurion_guard_platform_admin on platform_admins;
create trigger aurion_guard_platform_admin
  before insert or update on platform_admins
  for each row execute function aurion_guard_platform_admin();

-- Retrait des droits existants non autorisés (le trigger empêche leur retour).
delete from platform_admins pa
using users u
where u.id = pa.user_id
  and lower(u.email) not in (select email from platform_admin_allowlist);

-- ------------------------------------------------------------------ base de chiffre d'affaires
alter table organizations add column if not exists revenue_basis varchar(20) not null default 'billed';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'organizations_revenue_basis_check') then
    alter table organizations
      add constraint organizations_revenue_basis_check check (revenue_basis in ('billed','collected'));
  end if;
end $$;

-- ------------------------------------------------------------------ canaux du site public
create table if not exists site_channels(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  activity_id uuid not null references activities(id) on delete cascade,
  code varchar(40) not null,
  label varchar(120) not null,
  public_origin varchar(255) not null default '',
  contact_email varchar(254),
  contact_phone varchar(40),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(organization_id, code)
);
create index if not exists site_channels_org on site_channels(organization_id);

-- ------------------------------------------------------------------ catalogue public
-- kind = 'model' (appareil) ou 'repair' (réparation). public_price_ttc_cents reste NULL
-- tant que le prix n'est pas décidé : aucun prix n'est inventé, la demande part alors
-- en « à chiffrer » et l'administrateur saisit le montant avant l'envoi du devis.
create table if not exists site_catalog_items(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  activity_id uuid not null references activities(id) on delete cascade,
  kind varchar(10) not null check (kind in ('model','repair')),
  code varchar(80) not null,
  label varchar(160) not null,
  public_price_ttc_cents bigint check (public_price_ttc_cents is null or public_price_ttc_cents >= 0),
  duration_minutes integer check (duration_minutes is null or duration_minutes >= 0),
  warranty_months integer check (warranty_months is null or warranty_months >= 0),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(organization_id, activity_id, kind, code)
);
create index if not exists site_catalog_items_lookup
  on site_catalog_items(organization_id, activity_id, kind, active, sort_order);

-- ------------------------------------------------------------------ demandes de devis
-- Aucune donnée technique privée (prix d'achat, marge) n'est exposée par les routes
-- publiques : elles ne renvoient que l'identifiant et le statut de la demande.
create table if not exists site_quote_requests(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  activity_id uuid not null references activities(id) on delete cascade,
  status varchar(20) not null default 'pending'
    check (status in ('pending','approved','rejected','sent')),
  pricing_status varchar(20) not null default 'to_quote'
    check (pricing_status in ('calculated','to_quote')),
  first_name varchar(80) not null,
  last_name varchar(80) not null,
  email varchar(254) not null,
  phone varchar(40),
  model varchar(160),
  repairs jsonb not null default '[]'::jsonb,
  message text,
  pages integer check (pages is null or pages between 1 and 500),
  source_origin varchar(255),
  request_fingerprint varchar(64),
  client_id uuid references clients(id) on delete set null,
  quote_id uuid references quotes(id) on delete set null,
  total_ht_cents bigint check (total_ht_cents is null or total_ht_cents >= 0),
  total_vat_cents bigint check (total_vat_cents is null or total_vat_cents >= 0),
  total_ttc_cents bigint check (total_ttc_cents is null or total_ttc_cents >= 0),
  purchase_cost_cents bigint check (purchase_cost_cents is null or purchase_cost_cents >= 0),
  approved_at timestamptz,
  approved_by uuid references users(id) on delete set null,
  sent_at timestamptz,
  rejection_reason varchar(500),
  last_error varchar(200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists site_quote_requests_queue
  on site_quote_requests(organization_id, status, created_at desc);
create index if not exists site_quote_requests_activity
  on site_quote_requests(activity_id, created_at desc);

alter table site_channels enable row level security;
alter table site_catalog_items enable row level security;
alter table site_quote_requests enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='site_channels' and policyname='tenant_isolation') then
    create policy tenant_isolation on public.site_channels
      using (organization_id = aurion_tenant_org() or pg_has_role(current_user, 'aurion_admin', 'member'))
      with check (organization_id = aurion_tenant_org() or pg_has_role(current_user, 'aurion_admin', 'member'));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='site_catalog_items' and policyname='tenant_isolation') then
    create policy tenant_isolation on public.site_catalog_items
      using (organization_id = aurion_tenant_org() or pg_has_role(current_user, 'aurion_admin', 'member'))
      with check (organization_id = aurion_tenant_org() or pg_has_role(current_user, 'aurion_admin', 'member'));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='site_quote_requests' and policyname='tenant_isolation') then
    create policy tenant_isolation on public.site_quote_requests
      using (organization_id = aurion_tenant_org() or pg_has_role(current_user, 'aurion_admin', 'member'))
      with check (organization_id = aurion_tenant_org() or pg_has_role(current_user, 'aurion_admin', 'member'));
  end if;
end $$;

-- Contrôle de forme à l'écriture : l'e-mail public est toujours en minuscules et non vide.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'site_quote_requests_email_shape') then
    alter table site_quote_requests
      add constraint site_quote_requests_email_shape
      check (email = lower(email) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$');
  end if;
end $$;
