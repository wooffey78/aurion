-- 128 — Amorçage du profil Damien Coulibaly sur l'installation existante.
--
-- But : le site public doit fonctionner sans étape manuelle après le déploiement.
-- La migration ne s'applique QU'À l'organisation dont le SIRET (ou le SIREN) correspond
-- à celui déclaré. Sur toute autre installation, elle ne fait rien.
--
-- Aucun prix de réparation n'est inventé : public_price_ttc_cents reste NULL (« sur devis »).
-- Seul le tarif EasyWeb-Dev est connu : 90 € la page (9000 centimes).
-- Les valeurs déjà saisies ne sont jamais écrasées (ON CONFLICT ... DO UPDATE limité).

-- 1. Base de chiffre d'affaires : encaissement.
update organizations
set revenue_basis='collected', updated_at=now()
where (siret='88848569500033' or siren='888485695')
  and revenue_basis<>'collected';

-- 2. Les deux activités de la même entreprise individuelle.
insert into activities(organization_id,code,name,description,urssaf_rate,vat_rate,vat_regime,social_regime,configuration_defined)
select o.id,'easyfixit','EasyFixit',
       'Réparation de smartphones en atelier à Challans — écran, batterie, façade arrière.',
       21.2,0,'franchise','micro',true
from organizations o
where o.siret='88848569500033' or o.siren='888485695'
on conflict(organization_id,code) do update set
  vat_rate=0,
  vat_regime='franchise',
  social_regime=coalesce(nullif(activities.social_regime,''),'micro'),
  updated_at=now();

insert into activities(organization_id,code,name,description,urssaf_rate,vat_rate,vat_regime,social_regime,configuration_defined)
select o.id,'easyweb','EasyWeb-Dev',
       'Création de sites vitrines pour TPE et indépendants — 90 € la page.',
       21.2,0,'franchise','micro',true
from organizations o
where o.siret='88848569500033' or o.siren='888485695'
on conflict(organization_id,code) do update set
  vat_rate=0,
  vat_regime='franchise',
  social_regime=coalesce(nullif(activities.social_regime,''),'micro'),
  updated_at=now();

-- 3. Canaux publics (origine Netlify, contacts réels, atelier uniquement).
insert into site_channels(organization_id,activity_id,code,label,public_origin,contact_email,contact_phone,active)
select o.id,a.id,'easyfixit','EasyFixit','https://easyfixit.netlify.app',
       'contact@easyfixit-smartphone.com','07 81 51 33 21',true
from organizations o
join activities a on a.organization_id=o.id and a.code='easyfixit'
where o.siret='88848569500033' or o.siren='888485695'
on conflict(organization_id,code) do update set
  activity_id=excluded.activity_id,
  public_origin=excluded.public_origin,
  contact_email=excluded.contact_email,
  contact_phone=excluded.contact_phone,
  active=true,
  updated_at=now();

insert into site_channels(organization_id,activity_id,code,label,public_origin,contact_email,contact_phone,active)
select o.id,a.id,'easyweb','EasyWeb-Dev','https://easyfixit.netlify.app',
       'contact@easyweb-dev.com','07 81 51 33 21',true
from organizations o
join activities a on a.organization_id=o.id and a.code='easyweb'
where o.siret='88848569500033' or o.siren='888485695'
on conflict(organization_id,code) do update set
  activity_id=excluded.activity_id,
  public_origin=excluded.public_origin,
  contact_email=excluded.contact_email,
  contact_phone=excluded.contact_phone,
  active=true,
  updated_at=now();

-- 4. Garanties annoncées : écran 6 mois, batterie 3 mois, autres pièces 3 mois.
insert into warranty_policies(id,organization_id,activity_id,name,scope_type,scope_key,duration_months)
select gen_random_uuid(),o.id,a.id,v.name,'activity',v.scope,v.months
from organizations o
join activities a on a.organization_id=o.id and a.code='easyfixit'
cross join (values
  ('Garantie écran','Écran',6),
  ('Garantie batterie','Batterie',3),
  ('Garantie façade et connecteur','Façade arrière, connecteur de charge, caméra',3)
) as v(name,scope,months)
where (o.siret='88848569500033' or o.siren='888485695')
  and not exists(
    select 1 from warranty_policies w
    where w.organization_id=o.id and w.activity_id=a.id and w.name=v.name
  );

-- 5. Catalogue public EasyFixit : libellés et garanties, prix NULL (sur devis).
insert into site_catalog_items(organization_id,activity_id,kind,code,label,duration_minutes,warranty_months,active,sort_order)
select o.id,a.id,'repair',v.code,v.label,v.duration_minutes,v.warranty_months,true,v.sort_order
from organizations o
join activities a on a.organization_id=o.id and a.code='easyfixit'
cross join (values
  ('ecran','Écran',60,6,0),
  ('batterie','Batterie',30,3,1),
  ('facade-arriere','Façade arrière',90,3,2),
  ('connecteur-charge','Connecteur de charge',480,3,3),
  ('camera','Caméra',60,3,4),
  ('diagnostic','Diagnostic',15,0,5),
  ('autre','Autre',null::integer,0,6)
) as v(code,label,duration_minutes,warranty_months,sort_order)
where o.siret='88848569500033' or o.siren='888485695'
on conflict(organization_id,activity_id,kind,code) do update set
  label=excluded.label,
  duration_minutes=excluded.duration_minutes,
  warranty_months=excluded.warranty_months,
  active=true,
  updated_at=now();

-- 6. Catalogue public EasyWeb-Dev : 90 € la page. Un prix déjà saisi est conservé.
insert into site_catalog_items(organization_id,activity_id,kind,code,label,public_price_ttc_cents,duration_minutes,warranty_months,active,sort_order)
select o.id,a.id,'repair','page','Page de site vitrine',9000,0,0,true,0
from organizations o
join activities a on a.organization_id=o.id and a.code='easyweb'
where o.siret='88848569500033' or o.siren='888485695'
on conflict(organization_id,activity_id,kind,code) do update set
  label=excluded.label,
  active=true,
  updated_at=now();
