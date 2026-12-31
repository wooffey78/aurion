-- Détail EasyWeb-Dev encore affiché 21,2 + 0,3 + 0,48 (agrégé 25,8) après
-- les migrations 139/140 : la cause d'affichage est corrigée dans le code
-- (la nature BIC/BNC de l'activité prime sur le code APE de l'entreprise).
-- Cette migration ne répare que les lignes stockées restées incohérentes,
-- sur signature exacte et idempotente : activité BNC (ou nom EasyWeb),
-- agrégé 25,8, exactement un 21,2, un 0,3, un 0,48, somme 21,98.
-- Résultat 25,6 + 0,2 = 25,8. Aucun montant, document, paiement ni taux
-- agrégé touché ; EasyFixit (BIC, 21,98) intact.

do $$
declare
  a record;
begin
  for a in
    select act.id
      from activities act
     where (act.fiscal_nature='services_bnc'
            or regexp_replace(lower(act.name),'[^a-z0-9]','','g') like '%easyweb%')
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
