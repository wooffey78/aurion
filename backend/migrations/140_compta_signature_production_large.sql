-- 140 — Après PR #69 (migration 139) : historique décembre conforme,
-- mais alerte « CA facturé non affecté 130 € » toujours présente et détail
-- EasyWeb-Dev toujours 21,2 + 0,3 + 0,48 (agrégé 25,8).
--
-- Diagnostic : la 139 reconnaissait les activités par nom normalisé EXACT
-- ('easyfixit', 'easywebdev'). L'alerte encore libellée « facturé » prouve
-- revenue_basis toujours 'billed' : aucune des trois réparations de la 139
-- n'a correspondu. La forme réelle des noms en production est donc plus
-- longue que le seul nom de marque (ex. nom commercial complet), ou les
-- deux activités ne sont pas dans la même organisation.
--
-- Correctif ciblé, idempotent, reconnaissance par nom normalisé CONTENANT
-- la marque, sans toucher aucun document, paiement, montant ni taux agrégé :
-- 1. toute organisation 'billed' portant une activité EasyFixit ou EasyWeb
--    -> 'collected' (règle Damien : cotisations sur encaissé) ;
-- 2. fiscal_nature posée si NULL ou 'specific' (rattachement non confirmé) :
--    EasyFixit -> services_bic, EasyWeb -> services_bnc ; un choix confirmé
--    différent n'est jamais écrasé ;
-- 3. détail EasyWeb réparé sur signature incohérente : agrégé 25,8, lignes
--    contenant exactement un 21,2, un 0,3, un 0,48 et somme totale 21,98.
--    Résultat 25,6 + 0,2 = 25,8. EasyFixit intact.

update organizations o
   set revenue_basis='collected', updated_at=now()
 where o.revenue_basis='billed'
   and exists(select 1 from activities a where a.organization_id=o.id
               and (regexp_replace(lower(a.name),'[^a-z0-9]','','g') like '%easyfixit%'
                 or regexp_replace(lower(a.name),'[^a-z0-9]','','g') like '%easyweb%'));

update activities
   set fiscal_nature='services_bic', updated_at=now()
 where (fiscal_nature is null or fiscal_nature='specific')
   and regexp_replace(lower(name),'[^a-z0-9]','','g') like '%easyfixit%';

update activities
   set fiscal_nature='services_bnc', updated_at=now()
 where (fiscal_nature is null or fiscal_nature='specific')
   and regexp_replace(lower(name),'[^a-z0-9]','','g') like '%easyweb%';

do $$
declare
  a record;
begin
  for a in
    select act.id
      from activities act
     where regexp_replace(lower(act.name),'[^a-z0-9]','','g') like '%easyweb%'
       and act.urssaf_rate=25.8
       and (select coalesce(sum(c.rate),0) from activity_contributions c where c.activity_id=act.id)=21.98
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
