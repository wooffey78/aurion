-- 138 — Trois anomalies comptables constatées en production le 29/12/2026.
--
-- 1. Alerte fantôme « CA encaissé non affecté » de 130 € alors que les
--    encaissements sont à 0,00 € : l'organisation EasyFixit/EasyWeb-Dev créée
--    par l'onboarding est restée sur le défaut hérité revenue_basis='billed'
--    (migration 127), alors que la règle Aurion/Damien est l'encaissement
--    (bootstrapBusinessProfile pose 'collected', aucun écran ne propose le
--    choix). La ventilation par catégorie comptait donc la facture émise
--    impayée FAC-2026-0001 comme un encaissement non affecté.
--    Correctif : défaut des nouvelles organisations = 'collected', et bascule
--    ciblée des seules organisations portant les deux activités easyfixit +
--    easyweb encore en 'billed'. Aucun montant, paiement ou document touché.
--
-- 2. Détail des cotisations EasyWeb-Dev affiché 21,2 + 0,3 + 0,48 = 21,98 %
--    (signature artisan BIC) alors que le taux agrégé corrigé vaut 25,8 %.
--    La migration 135 ne réparait que la signature à 2 lignes avec agrégé
--    21,2 ; la signature réelle en production est à 3 lignes avec agrégé
--    déjà corrigé à 25,8. Correctif ciblé sur cette signature exacte
--    (code + agrégé + noms + taux + source + nombre de lignes) : détail
--    remplacé par 25,6 + 0,2 = 25,8, ligne Taxe CMA supprimée.
--    EasyFixit (21,2 + 0,3 + 0,48 = 21,98) est correct et intact.
--    Toute ventilation différente = personnalisée, jamais touchée.
--
-- 3. Historique mensuel vide malgré FAC-2026-0001 : corrigé côté code
--    (monthlyAccounting expose désormais les factures émises du mois,
--    distinctes des encaissements), aucune donnée à migrer.
--
-- Additive et idempotente. Aucun document émis, paiement, historique ou taux
-- personnalisé n'est réécrit ; les taux 21,98 % / 25,8 % sont inchangés.

alter table organizations alter column revenue_basis set default 'collected';

update organizations o
   set revenue_basis='collected', updated_at=now()
 where o.revenue_basis='billed'
   and exists(select 1 from activities a where a.organization_id=o.id and a.code='easyfixit')
   and exists(select 1 from activities a where a.organization_id=o.id and a.code='easyweb');

do $$
declare
  a record;
begin
  for a in
    select act.id
      from activities act
     where act.code='easyweb'
       and act.urssaf_rate=25.8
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
    delete from activity_contributions
     where activity_id=a.id
       and name='Taxe CMA' and rate=0.48
       and source='référentiel micro 2026';
  end loop;
end $$;
