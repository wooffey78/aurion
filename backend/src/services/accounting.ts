import { query } from '../db.js';
import { collectedPaymentsCte, unreconciledLegacyCte, legacyUnreconciledWarning, roundToCent } from './collected-revenue.js';
export interface MonthRow { month:string; revenueHt:number; collectedTtc:number; vat:number; purchases:number; purchaseVat:number; purchaseVatDefinitive:number; social:number; mileage:number; invoiceCount:number; invoicedHt?:number; invoicedCount?:number; expenseReports?:number; warnings:string[] }
const n=(v:any)=>Number(v||0);
/** Comptabilité de trésorerie : chaque versement est affecté au mois d'encaissement,
 * le montant restant de la facture est d'abord affecté au principal puis aux majorations.
 * Source d'encaissement UNIQUE : collectedPaymentsCte (paiements datés prouvés
 * uniquement) — la même pour écran, PDF, livre des recettes, FEC et rapport.
 * Les factures réglées sans ligne de paiement sont signalées en avertissement
 * (legacy non rapproché), jamais comptées en encaissé. */
export async function monthlyAccounting(orgId:string,activityId:string,year?:number):Promise<MonthRow[]>{
 const filter=year?"and date_trunc('year',paid_at)=make_date($3,1,1)":'';
 const params:any[]=[orgId,activityId];if(year)params.push(year);
 const entParams:any[]=[orgId,activityId];if(year)entParams.push(year);
 const act=(await query('select vat_rate,vat_regime from activities where id=$1 and organization_id=$2',[activityId,orgId]).catch(()=>({rows:[]}))).rows[0]||{};
 const franchise=Number(act.vat_rate??-1)===0||/franchise|293|CIBS/i.test(String(act.vat_regime||''));
 const [inv,ent,exp,refunds,issued,legacy]=await Promise.all([query(`
   with ${collectedPaymentsCte({org:'$1',activity:'$2'})},
   payment_rows as (
     select cp.*,
            coalesce((select sum(i.quantity) from quote_items i where i.quote_id=cp.quote_id),1)::numeric part_quantity,
            coalesce(sum(cp.amount) over(partition by cp.quote_id order by cp.paid_at,cp.payment_id nulls last rows between unbounded preceding and 1 preceding),0)::numeric paid_before,
            -- Coût km interne dans TOUS les modes (client_price compris) dès qu'un taux
            -- interne est renseigné ; en margin sans taux, mileage_total est le coût.
            (case when coalesce(cp.mileage_internal_rate,0)>0 then coalesce(cp.mileage_km,0)*cp.mileage_internal_rate
                  when cp.mileage_mode='margin' then coalesce(cp.mileage_total,0) else 0 end)::numeric internal_mileage,
            -- TVA d'achat : définitive en franchise (vente à 0 %, art. L. 233-3 du CIBS) si le taux
            -- fournisseur est connu ; déductible seulement si assujetti (vente > 0).
            (case when cp.purchase_vat_mode='exempt' or coalesce(cp.vat_rate,0)<>0 or cp.purchase_vat_rate is null then 0
                  else (coalesce(cp.part_cost,0)+coalesce(cp.shipping_cost,0))*cp.purchase_vat_rate/100 end)::numeric purchase_vat_definitive,
            (case when cp.purchase_vat_mode='exempt' or coalesce(cp.vat_rate,0)=0 then 0
                  else (coalesce(cp.part_cost,0)+coalesce(cp.shipping_cost,0))*coalesce(cp.purchase_vat_rate,cp.vat_rate,0)/100 end)::numeric purchase_vat_deductible,
            (case when coalesce(cp.vat_rate,0)=0 and coalesce(cp.purchase_vat_mode,'auto')<>'exempt'
                    and cp.purchase_vat_rate is null and coalesce(cp.part_cost,0)+coalesce(cp.shipping_cost,0)>0
                  then 1 else 0 end)::int purchase_vat_unknown,
            coalesce((select sum(coalesce((c->>'rate')::numeric,0)) from jsonb_array_elements(case when jsonb_typeof(cp.contribution_snapshot)='array' then cp.contribution_snapshot else '[]'::jsonb end) c where coalesce(c->>'basis','ca_ht')='ca_ht'),cp.urssaf_rate,0)::numeric social_rate
     from collected_payments cp
   ), allocated as (
     select pr.*,
       greatest(0,least(amount,greatest(0,coalesce(total_ttc,0)-paid_before)))::numeric base_amount,
       greatest(0,amount-greatest(0,least(amount,greatest(0,coalesce(total_ttc,0)-paid_before))))::numeric penalty_amount,
       -- Coûts directs proratisés : pièces+livraison+MO interne+km interne+TVA d'achat
       -- DÉFINITIVE (franchise) — elle ne disparaît plus du solde.
       (coalesce(part_cost,0)+coalesce(shipping_cost,0)+coalesce(labor_internal_cost_ht,0)+internal_mileage+purchase_vat_definitive)::numeric base_cost
     from payment_rows pr
   )
   select to_char(date_trunc('month',paid_at),'YYYY-MM-DD') as "month",
          sum(amount)::numeric collected_ttc,
          sum(base_amount/nullif(1+vat_rate/100,0)+penalty_amount)::numeric revenue_ht,
          sum(base_amount-(base_amount/nullif(1+vat_rate/100,0)))::numeric vat,
          sum(base_cost*case when coalesce(total_ttc,0)>0 then least(1,base_amount/nullif(total_ttc,0)) else 0 end)::numeric purchases,
          sum(purchase_vat_deductible*case when coalesce(total_ttc,0)>0 then least(1,base_amount/nullif(total_ttc,0)) else 0 end)::numeric purchase_vat,
          sum(purchase_vat_definitive*case when coalesce(total_ttc,0)>0 then least(1,base_amount/nullif(total_ttc,0)) else 0 end)::numeric purchase_vat_definitive,
          -- Cotisations sur l'encaissé HT (km facturé inclus : élément du prix), taux figés.
          sum(((base_amount/nullif(1+vat_rate/100,0))+penalty_amount)*social_rate/100)::numeric social,
          sum(purchase_vat_unknown)::int purchase_vat_unknown,
          sum(case when social_rate=0 and base_amount>0 then 1 else 0 end)::int social_rate_missing,
          sum((case when mileage_mode='client_price' then coalesce(mileage_total,0) else 0 end)
              *case when coalesce(total_ttc,0)>0 then least(1,base_amount/nullif(total_ttc,0)) else 0 end)::numeric mileage,
          count(distinct quote_id)::int invoice_count
   from allocated where paid_at is not null ${filter}
   group by 1`,params),query(`select to_char(date_trunc('month',entry_date),'YYYY-MM-DD') as "month",coalesce(sum(case when entry_type='purchase' then amount else 0 end),0)::numeric purchases,coalesce(sum(case when entry_type='social' then amount else 0 end),0)::numeric social,coalesce(sum(case when entry_type='sav' then amount else 0 end),0)::numeric sav from accounting_entries where organization_id=$1 and activity_id=$2 and voided_at is null ${year?"and date_trunc('year',entry_date)=make_date($3,1,1)":''} group by 1`,entParams),
  // Notes de frais : HT + TVA déductible si assujetti ; TTC (TVA définitive) en franchise.
  query(`select to_char(date_trunc('month',spent_on),'YYYY-MM-DD') as "month",coalesce(sum(amount_ttc-vat_amount),0)::numeric ht,coalesce(sum(vat_amount),0)::numeric vat,coalesce(sum(amount_ttc),0)::numeric ttc from expense_reports where organization_id=$1 and activity_id=$2 ${year?"and date_trunc('year',spent_on)=make_date($3,1,1)":''} group by 1`,entParams),
  // Remboursements d'avoirs (main) : HT/TVA/cotisations/encaissé TTC retranchés au mois du remboursement.
  query(`select to_char(date_trunc('month',r.paid_at),'YYYY-MM-DD') as "month",
    coalesce(sum(r.amount),0)::numeric ttc,
    coalesce(sum(r.amount*case when cn.total_ttc>0 then cn.total_ht/cn.total_ttc else 1 end),0)::numeric ht,
    coalesce(sum(r.amount-r.amount*case when cn.total_ttc>0 then cn.total_ht/cn.total_ttc else 1 end),0)::numeric vat,
    coalesce(sum(r.amount*case when cn.total_ttc>0 then cn.total_ht/cn.total_ttc else 1 end*
      coalesce((select sum(coalesce((c->>'rate')::numeric,0)) from jsonb_array_elements(case when jsonb_typeof(cn.contribution_snapshot)='array' then cn.contribution_snapshot else '[]'::jsonb end) c where coalesce(c->>'basis','ca_ht')='ca_ht'),cn.urssaf_rate,0)/100),0)::numeric social
    from invoice_refunds r join quotes cn on cn.id=r.credit_note_id and cn.organization_id=r.organization_id
    where r.organization_id=$1 and r.activity_id=$2 ${year?"and date_trunc('year',r.paid_at)=make_date($3,1,1)":''} group by 1`,entParams),
  // Factures ÉMISES du mois (historique mensuel, anomalie 29/12/2026) : une facture
  // émise impayée (ex. FAC-2026-0001, 130,00 €) doit apparaître dans l'historique,
  // distincte des encaissements qui restent à 0,00 € tant qu'elle n'est pas réglée.
  // Jamais additionnée au CA encaissé, aux cotisations ni au solde.
  query(`select to_char(date_trunc('month',q.created_at),'YYYY-MM-DD') as "month",
    coalesce(sum(q.total_ht),0)::numeric invoiced_ht, count(*)::int invoiced_count
    from quotes q where q.organization_id=$1 and q.activity_id=$2 and q.document_type='invoice'
      and lower(coalesce(q.status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted','draft','brouillon')
      ${year?"and date_trunc('year',q.created_at)=make_date($3,1,1)":''} group by 1`,params),
  // Legacy non rapproché, filtré par activité et année : avertissement par mois, 0 € encaissé.
  query(`with ${unreconciledLegacyCte({org:'$1',activity:'$2'})}
    select to_char(date_trunc('month',legacy_at),'YYYY-MM-DD') as "month",
           count(*)::int n, coalesce(sum(amount),0)::numeric total
    from unreconciled_legacy where legacy_at is not null ${year?"and date_trunc('year',legacy_at)=make_date($3,1,1)":''} group by 1`,params)]);
 const byMonth=new Map<string,MonthRow>();
 const blank=(month:string):MonthRow=>({month,revenueHt:0,collectedTtc:0,vat:0,purchases:0,purchaseVat:0,purchaseVatDefinitive:0,social:0,mileage:0,invoiceCount:0,invoicedHt:0,invoicedCount:0,warnings:[]});
 for(const r of inv.rows){if(!r.month)continue;const k=String(r.month).slice(0,10);const row:MonthRow={...blank(k),revenueHt:n(r.revenue_ht),collectedTtc:n(r.collected_ttc),vat:n(r.vat),purchases:n(r.purchases),purchaseVat:n(r.purchase_vat),purchaseVatDefinitive:n(r.purchase_vat_definitive),social:n(r.social),mileage:n(r.mileage),invoiceCount:Number(r.invoice_count||0)};
   if(Number(r.purchase_vat_unknown||0)>0)row.warnings.push('TVA d’achat non renseignée en franchise en base (art. L. 233-3 du CIBS) sur au moins un document encaissé : charge définitive absente des coûts. Renseignez le taux fournisseur (ex. 20 %).');
   if(Number(r.social_rate_missing||0)>0)row.warnings.push('Cotisations non calculables sur au moins un encaissement : aucun taux (snapshot du document ou taux URSSAF historique) n’est enregistré. Le montant affiché est donc incomplet ; vérifiez le taux avant toute déclaration.');
   byMonth.set(k,row)}
 for(const r of refunds.rows){if(!r.month)continue;const k=String(r.month).slice(0,10);const cur:MonthRow=byMonth.get(k)||blank(k);cur.collectedTtc-=n(r.ttc);cur.revenueHt-=n(r.ht);cur.vat-=n(r.vat);cur.social-=n(r.social);byMonth.set(k,cur)}
 for(const r of ent.rows){if(!r.month)continue;const k=String(r.month).slice(0,10);const cur=byMonth.get(k)||blank(k);cur.purchases+=n(r.purchases);cur.social+=n(r.social);cur.revenueHt+=n(r.sav);byMonth.set(k,cur)}
 for(const r of exp.rows){if(!r.month)continue;const k=String(r.month).slice(0,10);const cur:MonthRow=byMonth.get(k)||blank(k);
   // En franchise, la TVA des notes de frais est aussi définitive : coût TTC, rien de déductible.
   if(franchise){cur.purchases+=n(r.ttc);cur.purchaseVatDefinitive+=n(r.vat);cur.expenseReports=(cur.expenseReports||0)+n(r.ttc);}
   else{cur.purchases+=n(r.ht);cur.purchaseVat+=n(r.vat);cur.expenseReports=(cur.expenseReports||0)+n(r.ht);}
   byMonth.set(k,cur)}
 for(const r of issued.rows){if(!r.month)continue;const k=String(r.month).slice(0,10);const cur:MonthRow=byMonth.get(k)||blank(k);cur.invoicedHt=n(r.invoiced_ht);cur.invoicedCount=Number(r.invoiced_count||0);byMonth.set(k,cur)}
 for(const r of legacy.rows){if(!r.month)continue;const k=String(r.month).slice(0,10);const cur:MonthRow=byMonth.get(k)||blank(k);const w=legacyUnreconciledWarning(Number(r.n||0),n(r.total));if(w&&!cur.warnings.includes(w))cur.warnings.push(w);byMonth.set(k,cur)}
 // Arrondi au centime de chaque agrégat mensuel : aucun résidu flottant ne remonte à l'écran.
 for(const row of byMonth.values()){row.revenueHt=roundToCent(row.revenueHt);row.collectedTtc=roundToCent(row.collectedTtc);row.vat=roundToCent(row.vat);row.purchases=roundToCent(row.purchases);row.purchaseVat=roundToCent(row.purchaseVat);row.purchaseVatDefinitive=roundToCent(row.purchaseVatDefinitive);row.social=roundToCent(row.social);row.mileage=roundToCent(row.mileage);if(row.expenseReports!==undefined)row.expenseReports=roundToCent(row.expenseReports);row.invoicedHt=roundToCent(row.invoicedHt||0)}
 return [...byMonth.values()].sort((a,b)=>+new Date(b.month)-+new Date(a.month));
}
