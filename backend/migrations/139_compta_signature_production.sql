-- 139 — Signature réelle de production après bascule du 30/12/2026 (14 h 15).
--
-- Re-vérification 14 h 18 : historique décembre conforme (130 € émis /
-- 0 € encaissé), mais alerte « CA facturé non affecté 130 € » toujours
-- présente, cotisations à 0 et détail EasyWeb-Dev toujours
-- 21,2 + 0,3 + 0,48 malgré un total de 25,8.
--
-- Cause : les activités de production ont été créées par l'onboarding,
-- pas par le seed. Le code d'une activité créée manuellement est le slug
-- du nom (routes/business.ts) : « EasyWeb-Dev » donne 'easyweb-dev', et
-- l'activité principale renommée « EasyFixit » garde le code 'principale'.
-- La migration 138 exigeait les codes seed 'easyfixit' + 'easyweb' et,
-- pour le détail, les noms/source exacts du seed : aucune de ses deux
-- conditions ne correspondait à la signature de production, elle a donc
-- été un no-op sur ces deux points (l'historique, côté code, est corrigé).
-- De plus fiscal_nature est restée NULL : sans catégorie de repli, le CA
-- tombe en « non affecté » et les cotisations ne sont pas estimées (0 €).
--
-- Correctif ciblé, idempotent, par NOM normalisé d'activité (insensible à
-- la casse, aux espaces et aux tirets), sans toucher aucun document,
-- paiement, montant ni taux agrégé :
-- 1. organisation portant EasyFixit + EasyWeb-Dev encore en 'billed'
--    -> 'collected' (règle Damien : cotisations sur encaissé) ;
-- 2. fiscal_nature posée seulement si NULL : EasyFixit -> services_bic,
--    EasyWeb-Dev -> services_bnc (jamais d'écrasement d'un choix) ;
-- 3. détail EasyWeb-Dev réparé seulement sur la signature incohérente
--    exacte : agrégé 25,8, exactement 3 lignes de taux {21,2 ; 0,3 ; 0,48}
--    (noms et source libres : ceux de l'onboarding diffèrent du seed).
--    Résultat : 25,6 + 0,2 = 25,8, ligne 0,48 supprimée.
--    EasyFixit (21,2 + 0,3 + 0,48 = 21,98) et toute ventilation différente
--    restent intacts.

update organizations o
   set revenue_basis='collected', updated_at=now()
 where o.revenue_basis='billed'
   and exists(select 1 from activities a where a.organization_id=o.id
               and regexp_replace(lower(a.name),'[^a-z0-9]','','g')='easyfixit')
   and exists(select 1 from activities a where a.organization_id=o.id
               and regexp_replace(lower(a.name),'[^a-z0-9]','','g') in ('easywebdev','easyweb'));

update activities
   set fiscal_nature='services_bic', updated_at=now()
 where fiscal_nature is null
   and regexp_replace(lower(name),'[^a-z0-9]','','g')='easyfixit';

update activities
   set fiscal_nature='services_bnc', updated_at=now()
 where fiscal_nature is null
   and regexp_replace(lower(name),'[^a-z0-9]','','g') in ('easywebdev','easyweb');

do $$
declare
  a record;
begin
  for a in
    select act.id
      from activities act
     where regexp_replace(lower(act.name),'[^a-z0-9]','','g') in ('easywebdev','easyweb')
       and act.urssaf_rate=25.8
       and (select count(*) from activity_contributions c where c.activity_id=act.id)=3
       and (select count(*) from activity_contributions c where c.activity_id=act.id and c.rate=21.2)=1
       and (select count(*) from activity_contributions c where c.activity_id=act.id and c.rate=0.3)=1
       and (select count(*) from activity_contributions c where c.activity_id=act.id and c.rate=0.48)=1
  loop
    update activity_contributions
       set rate=case rate when 21.2 then 25.6 when 0.3 then 0.2 else rate end,
           updated_at=now()
     where activity_id=a.id and rate in (21.2,0.3);
    delete from activity_contributions
     where activity_id=a.id and rate=0.48;
  end loop;
end $$;
