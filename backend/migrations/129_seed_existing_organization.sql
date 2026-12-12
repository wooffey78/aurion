-- 129 — Complément d'amorçage : organisation déjà présente, SIRET éventuellement vide.
--
-- La migration 128 ne cible que le SIRET exact. Sur une installation où l'organisation
-- existe déjà sans SIRET renseigné (ou avec une autre forme), elle ne faisait rien.
-- Ici :
--  * on retient l'organisation au SIRET/SIREN déclaré, sinon l'unique organisation ;
--  * on applique le même profil idempotent (deux activités, canaux, garanties, catalogue) ;
--  * on promeut l'administrateur de référence SI son compte existe déjà (le déclencheur
--    d'allowlist l'autorise, toute autre adresse resterait refusée).
--
-- Aucune organisation n'est créée : sans compte, rien n'est inventé. Aucun prix de
-- réparation n'est inventé. Aucune migration antérieure n'est modifiée.

do $$
declare target uuid;
begin
  select id into target from organizations
   where siret='88848569500033' or siren='888485695' or siret='888 485 695 00033'
   limit 1;
  if target is null then
    select id into target from organizations
     where (select count(*) from organizations)=1
     limit 1;
  end if;

  if target is not null then
    update organizations
       set revenue_basis='collected',
           siren=coalesce(nullif(siren,''),'888485695'),
           siret=coalesce(nullif(siret,''),'88848569500033'),
           updated_at=now()
     where id=target;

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
    select target,a.id,'easyfixit','EasyFixit','https://easyfixit.netlify.app','contact@easyfixit-smartphone.com','07 81 51 33 21',true
      from activities a where a.organization_id=target and a.code='easyfixit'
    on conflict(organization_id,code) do update set
      activity_id=excluded.activity_id,public_origin=excluded.public_origin,
      contact_email=excluded.contact_email,contact_phone=excluded.contact_phone,
      active=true,updated_at=now();

    insert into site_channels(organization_id,activity_id,code,label,public_origin,contact_email,contact_phone,active)
    select target,a.id,'easyweb','EasyWeb-Dev','https://easyfixit.netlify.app','contact@easyweb-dev.com','07 81 51 33 21',true
      from activities a where a.organization_id=target and a.code='easyweb'
    on conflict(organization_id,code) do update set
      activity_id=excluded.activity_id,public_origin=excluded.public_origin,
      contact_email=excluded.contact_email,contact_phone=excluded.contact_phone,
      active=true,updated_at=now();

    insert into warranty_policies(id,organization_id,activity_id,name,scope_type,scope_key,duration_months)
    select gen_random_uuid(),target,a.id,v.name,'activity',v.scope,v.months
      from activities a
      cross join (values
        ('Garantie écran','Écran',6),
        ('Garantie batterie','Batterie',3),
        ('Garantie façade et connecteur','Façade arrière, connecteur de charge, caméra',3)
      ) as v(name,scope,months)
     where a.organization_id=target and a.code='easyfixit'
       and not exists(select 1 from warranty_policies w where w.organization_id=target and w.activity_id=a.id and w.name=v.name);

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
      label=excluded.label,duration_minutes=excluded.duration_minutes,
      warranty_months=excluded.warranty_months,active=true,updated_at=now();

    insert into site_catalog_items(organization_id,activity_id,kind,code,label,public_price_ttc_cents,duration_minutes,warranty_months,active,sort_order)
    select target,a.id,'repair','page','Page de site vitrine',9000,0,0,true,0
      from activities a where a.organization_id=target and a.code='easyweb'
    on conflict(organization_id,activity_id,kind,code) do update set
      label=excluded.label,active=true,updated_at=now();
  end if;

  -- Promotion de l'administrateur de référence si son compte existe déjà.
  insert into platform_admins(user_id)
  select id from users where lower(email)='wooffey78mlj85@gmail.com'
  on conflict do nothing;
end $$;
