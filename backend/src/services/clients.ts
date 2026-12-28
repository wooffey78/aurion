import { query } from '../db.js';
import { roundToCent } from './collected-revenue.js';

/** Vue complète d'un client : coordonnées, historique commercial, rendez-vous, appareils / dossiers. */
export async function clientSummary(orgId: string, id: string) {
  const c = (await query('select id,name,email,phone,address,intervention_address,estimated_minutes,activity_id,created_at,(avatar_key is not null) as has_avatar from clients where id=$1 and organization_id=$2', [id, orgId])).rows[0];
  if (!c) return null;
  const [docsResult,appointmentsResult,summaryResult,appointmentCountResult] = await Promise.all([
    query(`select id,number,document_type,status,payment_status,amount_paid,total_ttc,intervention,created_at,sent_at,activity_id,
      coalesce((select sum(p.amount) from invoice_payments p where p.quote_id=quotes.id),0)::numeric collected_ttc
      from quotes where client_id=$1 and organization_id=$2 and ($3::uuid is null or activity_id=$3::uuid) order by created_at desc limit 200`, [id, orgId, c.activity_id || null]),
    query(`select id,title,starts_at,ends_at,status from appointments where client_id=$1 and organization_id=$2 order by starts_at desc limit 30`, [id, orgId]),
    query(`select
      count(*) filter(where document_type='invoice' and lower(coalesce(status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted'))::int invoice_count,
      coalesce(sum(total_ttc) filter(where document_type='invoice' and lower(coalesce(status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted')),0)::numeric issued_ttc,
      -- Encaissé prouvé uniquement : somme des lignes invoice_payments. Le statut
      -- « paid » sans ligne (legacy non rapproché) ne crée aucun encaissement fantôme.
      coalesce((select sum(p.amount) from invoice_payments p join quotes iq on iq.id=p.quote_id
        where iq.client_id=$1 and iq.organization_id=$2 and ($3::uuid is null or iq.activity_id=$3::uuid)
          and iq.document_type='invoice' and lower(coalesce(iq.status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted')),0)::numeric paid_ttc,
      coalesce(sum(case when document_type='invoice' and lower(coalesce(status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted') then greatest(0,total_ttc-coalesce((select sum(p.amount) from invoice_payments p where p.quote_id=quotes.id),0)) else 0 end),0)::numeric remaining_ttc,
      coalesce(sum(case when document_type='invoice' and lower(coalesce(status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted')
        and payment_status in ('paid','partially_paid') and coalesce(amount_paid,0)>0
        and not exists(select 1 from invoice_payments p where p.quote_id=quotes.id)
        then amount_paid else 0 end),0)::numeric unreconciled_legacy_ttc,
      count(*) filter(where document_type<>'invoice' and lower(coalesce(status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted','rejected','refused'))::int quote_count,
      coalesce(sum(total_ttc) filter(where document_type<>'invoice' and lower(coalesce(status,'')) not in ('canceled','cancelled','annulé','annule','void','deleted','rejected','refused','accepted')),0)::numeric pending_quotes_ttc
      from quotes where client_id=$1 and organization_id=$2 and ($3::uuid is null or activity_id=$3::uuid)`, [id, orgId, c.activity_id || null]),
    query(`select count(*)::int n from appointments where client_id=$1 and organization_id=$2 and starts_at>=now() and status not in ('canceled','cancelled','deleted','completed')`, [id, orgId]),
  ]);
  const docs=docsResult.rows, appointments=appointmentsResult.rows, summary=summaryResult.rows[0]||{}, appointmentCount=Number(appointmentCountResult.rows[0]?.n||0);
  const devices = (await query(`select id,type,brand,model,imei,serial_number from devices where client_id=$1 and organization_id=$2 order by created_at desc limit 30`, [id, orgId])).rows;
  const invoices = docs.filter((d: any) => d.document_type === 'invoice'), quotes = docs.filter((d: any) => d.document_type !== 'invoice');
  const lastBilling = (await query(`select invoice_address_source from quotes where client_id=$1 and organization_id=$2 and invoice_address_source is not null order by updated_at desc limit 1`, [id, orgId])).rows[0]?.invoice_address_source || null;
  // 15.4.67 — le temps manuel de la fiche est la valeur FIXE du client (estimated_minutes),
  // comptée UNE SEULE FOIS quel que soit le nombre de sessions terminées (harmonisé avec le
  // compteur global /time-metrics : interagir plusieurs fois avec la fiche ne cumule pas
  // l'estimation). Le temps réel reste la durée cumulée des sessions réellement chronométrées.
  const tm=(await query(`select coalesce(sum(duration_seconds),0) actual_seconds,count(*)::int completed_sessions
    from client_time_sessions where client_id=$1 and organization_id=$2 and excluded_at is null and status='completed' and ended_at is not null`,[id,orgId])).rows[0];
  const estimatedMinutes=Number(c.estimated_minutes||0), actualMinutes=Number(tm?.actual_seconds||0)/60;
  return {
    client: {...c,last_invoice_address_source:lastBilling}, documents: docs, appointments, devices,
    stats: { invoiceCount:Number(summary.invoice_count||0), quoteCount:Number(summary.quote_count||0), invoicedTtc:roundToCent(summary.issued_ttc), paidTtc:roundToCent(summary.paid_ttc), remainingTtc:roundToCent(summary.remaining_ttc), unreconciledLegacyTtc:roundToCent(summary.unreconciled_legacy_ttc), pendingQuotesTtc:Number(summary.pending_quotes_ttc||0), appointmentCount, lastActivity: docs[0]?.created_at || appointments[0]?.starts_at || c.created_at, timeSessionCount:Number(tm?.completed_sessions||0), estimatedMinutes, actualMinutes, savedMinutes: Math.max(0,estimatedMinutes-actualMinutes) },
  };
}
