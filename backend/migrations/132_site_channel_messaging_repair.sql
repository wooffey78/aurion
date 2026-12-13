-- 132 — Réparation canal public site + messagerie (idempotent).
--
-- Les seeds 128/129/131 pouvaient ne rien cibler si l'organisation de Damien a été
-- créée après leur passage, ou si plusieurs organisations coexistent sans SIRET.
-- Cible, dans l'ordre : SIRET/SIREN déclaré, organisation du compte administrateur
-- de référence, sinon unique organisation. Aucun prix de réparation inventé.

do $$
declare target uuid;
begin
  select id into target from organizations
   where siret='88848569500033' or siren='888485695' or siret='888 485 695 00033'
   limit 1;
  if target is null then
    select m.organization_id into target
      from organization_members m join users u on u.id=m.user_id
     where lower(u.email)='wooffey78mlj85@gmail.com'
     order by case when m.role='owner' then 0 when m.role='admin' then 1 else 2 end, m.created_at
     limit 1;
  end if;
  if target is null then
    select id into target from organizations where (select count(*) from organizations)=1 limit 1;
  end if;
  if target is null then
    raise notice '132: aucune organisation cible, migration sans effet.';
    return;
  end if;

  update organizations set
    revenue_basis='collected',
    siren=coalesce(nullif(siren,''),'888485695'),
    siret=coalesce(nullif(siret,''),'88848569500033'),
    updated_at=now()
  where id=target;

  insert into platform_admins(user_id)
  select id from users where lower(email)='wooffey78mlj85@gmail.com'
  on conflict do nothing;

  insert into activities(organization_id,code,name,description,urssaf_rate,vat_rate,vat_regime,social_regime,configuration_defined)
  values
    (target,'easyfixit','EasyFixit','Réparation de smartphones en atelier à Challans — écran, batterie, façade arrière.',21.2,0,'franchise','micro',true),
    (target,'easyweb','EasyWeb-Dev','Création de sites vitrines pour TPE et indépendants — 90 € la page.',21.2,0,'franchise','micro',true)
  on conflict(organization_id,code) do update set
    vat_rate=0,
    vat_regime='franchise',
    social_regime=coalesce(nullif(activities.social_regime,''),'micro'),
    updated_at=now();

  insert into site_channels(organization_id,activity_id,code,label,public_origin,contact_email,contact_phone,active)
  select target,a.id,v.code,v.label,'https://easyfixit.netlify.app',v.email,'07 81 51 33 21',true
    from activities a
    join (values
      ('easyfixit','EasyFixit','contact@easyfixit-smartphone.com'),
      ('easyweb','EasyWeb-Dev','contact@easyweb-dev.com')
    ) as v(code,label,email) on v.code=a.code
   where a.organization_id=target
  on conflict(organization_id,code) do update set
    activity_id=excluded.activity_id,
    public_origin=excluded.public_origin,
    contact_email=excluded.contact_email,
    contact_phone=excluded.contact_phone,
    active=true,
    updated_at=now();

  -- Cotisations : uniquement si l'activité n'a AUCUNE ligne (une saisie existante est conservée).
  insert into activity_contributions(activity_id,name,rate,basis,mandatory,variable,source,position)
  select a.id,v.name,v.rate,'ca_ht',true,false,'référentiel micro 2026',v.position
    from activities a
    cross join (values
      ('Cotisations sociales',21.2,0),
      ('Contribution à la formation professionnelle',0.3,1)
    ) as v(name,rate,position)
   where a.organization_id=target and a.code in ('easyfixit','easyweb')
     and not exists(select 1 from activity_contributions c where c.activity_id=a.id)
  on conflict(activity_id,name) do nothing;

  -- Taxe CMA artisan (0,48 %) : total de référence 21,2 + 0,3 + 0,48 = 21,98 %.
  insert into activity_contributions(activity_id,name,rate,basis,mandatory,variable,source,position)
  select a.id,'Taxe CMA',0.48,'ca_ht',true,false,'référentiel micro 2026',2
    from activities a
   where a.organization_id=target and a.code='easyfixit'
  on conflict(activity_id,name) do nothing;

  -- Catalogue EasyFixit : libellés/garanties, prix NULL (sur devis).
  insert into site_catalog_items(organization_id,activity_id,kind,code,label,duration_minutes,warranty_months,active,sort_order)
  select target,a.id,'repair',v.code,v.label,v.duration_minutes,v.warranty_months,true,v.sort_order
    from activities a
    cross join (values
      ('ecran','Écran',60,6,0),
      ('batterie','Batterie',30,3,1),
      ('facade-arriere','Façade arrière',90,3,2),
      ('connecteur-charge','Connecteur de charge',480,3,3),
      ('camera','Caméra',60,3,4),
      ('diagnostic','Diagnostic',15,0,5),
      ('autre','Autre',null::integer,0,6)
    ) as v(code,label,duration_minutes,warranty_months,sort_order)
   where a.organization_id=target and a.code='easyfixit'
  on conflict(organization_id,activity_id,kind,code) do update set
    label=excluded.label,
    duration_minutes=excluded.duration_minutes,
    warranty_months=excluded.warranty_months,
    active=true,
    updated_at=now();

  -- Catalogue EasyWeb : 90 € la page. Un prix déjà saisi (> 0) n'est jamais écrasé.
  insert into site_catalog_items(organization_id,activity_id,kind,code,label,public_price_ttc_cents,duration_minutes,warranty_months,active,sort_order)
  select target,a.id,'repair','page','Page de site vitrine',9000,0,0,true,0
    from activities a
   where a.organization_id=target and a.code='easyweb'
  on conflict(organization_id,activity_id,kind,code) do update set
    label=excluded.label,
    public_price_ttc_cents=case
      when site_catalog_items.public_price_ttc_cents is null or site_catalog_items.public_price_ttc_cents=0
        then excluded.public_price_ttc_cents
      else site_catalog_items.public_price_ttc_cents
    end,
    active=true,
    updated_at=now();
end $$;
