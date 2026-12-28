-- 135 — Réconciliation ciblée des taux de cotisations des profils EasyFixit/EasyWeb.
--
-- Migration additive et idempotente. Elle ne corrige que la signature exacte créée
-- par la migration 131 (source + noms + taux + nombre de lignes). Toute ventilation
-- différente est considérée comme personnalisée et reste intacte.
-- Aucun document émis, paiement, historique ou taux personnalisé n'est réécrit.

do $$
declare
  a record;
begin
  -- EasyFixit : 21,2 % social + 0,3 % CFP + 0,48 % CMA = 21,98 %.
  for a in
    select act.id
      from activities act
     where act.code='easyfixit'
       and act.urssaf_rate=21.2
       and (select count(*) from activity_contributions c where c.activity_id=act.id)=3
       and exists(select 1 from activity_contributions c where c.activity_id=act.id
                   and c.name='Cotisations sociales' and c.rate=21.2
                   and c.source='référentiel micro 2026')
       and exists(select 1 from activity_contributions c where c.activity_id=act.id
                   and c.name='Contribution à la formation professionnelle' and c.rate=0.3
                   and c.source='référentiel micro 2026')
       and exists(select 1 from activity_contributions c where c.activity_id=act.id
                   and c.name='Taxe CMA' and c.rate=0.48
                   and c.source='référentiel micro 2026')
  loop
    update activities set urssaf_rate=21.98, updated_at=now() where id=a.id;
  end loop;

  -- EasyWeb-Dev : 25,6 % social + 0,2 % CFP = 25,8 %.
  -- Ne touche qu'aux deux lignes erronées exactes issues du seed 131.
  for a in
    select act.id
      from activities act
     where act.code='easyweb'
       and act.urssaf_rate=21.2
       and (select count(*) from activity_contributions c where c.activity_id=act.id)=2
       and exists(select 1 from activity_contributions c where c.activity_id=act.id
                   and c.name='Cotisations sociales' and c.rate=21.2
                   and c.source='référentiel micro 2026')
       and exists(select 1 from activity_contributions c where c.activity_id=act.id
                   and c.name='Contribution à la formation professionnelle' and c.rate=0.3
                   and c.source='référentiel micro 2026')
  loop
    update activities set urssaf_rate=25.8, updated_at=now() where id=a.id;
    update activity_contributions
       set rate=case name
         when 'Cotisations sociales' then 25.6
         when 'Contribution à la formation professionnelle' then 0.2
         else rate
       end,
       updated_at=now()
     where activity_id=a.id
       and source='référentiel micro 2026'
       and ((name='Cotisations sociales' and rate=21.2)
         or (name='Contribution à la formation professionnelle' and rate=0.3));
  end loop;
end $$;
