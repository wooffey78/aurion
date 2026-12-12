-- 130 — Profil fiscal déclaré, plafonds EI et protection des documents émis.
-- Migration additive/idempotente : aucune facture historique n'est réécrite.

do $$
declare target uuid;
begin
  select id into target from organizations
   where siret='88848569500033' or siren='888485695'
   order by created_at limit 1;
  if target is null and (select count(*) from organizations)=1 then
    select id into target from organizations limit 1;
  end if;
  if target is not null then
    update organizations set revenue_basis='collected',vl_option='non',vl_verified=true,
      vl_effective_from='2026-12-12',urssaf_periodicity='mensuelle',
      urssaf_periodicity_effective_from='2026-12-12',urssaf_periodicity_changed_at=coalesce(urssaf_periodicity_changed_at,now()),
      updated_at=now()
    where id=target;

    insert into fiscal_options_history(organization_id,field,value,effective_from,source)
    select target,'vl_option','non','2026-12-12','déclaration Damien / Muse'
    where not exists(select 1 from fiscal_options_history where organization_id=target and field='vl_option' and value='non' and effective_from='2026-12-12');
    insert into fiscal_options_history(organization_id,field,value,effective_from,source)
    select target,'urssaf_periodicity','mensuelle','2026-12-12','déclaration Damien / Muse'
    where not exists(select 1 from fiscal_options_history where organization_id=target and field='urssaf_periodicity' and value='mensuelle' and effective_from='2026-12-12');

    update activities set urssaf_rate=25.6,updated_at=now()
      where organization_id=target and code='easyweb';
    update activities set urssaf_rate=21.2,updated_at=now()
      where organization_id=target and code='easyfixit';
  end if;
end $$;

-- La règle activité mixte comporte un plafond global entreprise individuelle.
update regulatory_thresholds set values=values || '{"mixedGlobal":203100}'::jsonb
 where domain='micro' and effective_from='2026-01-01'
   and coalesce(values->>'mixedGlobal','')='';

-- Avoirs dans le même registre documentaire que les devis et factures.
alter table quotes add column if not exists reverses_document_id uuid references quotes(id) on delete restrict;
create index if not exists idx_quotes_reversed_document on quotes(organization_id,reverses_document_id)
  where reverses_document_id is not null;

create table if not exists invoice_refunds(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  activity_id uuid references activities(id) on delete restrict,
  invoice_id uuid not null references quotes(id) on delete restrict,
  credit_note_id uuid not null references quotes(id) on delete restrict,
  amount numeric(12,2) not null check(amount>0),
  paid_at timestamptz not null,
  payment_method varchar(20) not null default 'other',
  reference varchar(160),
  note text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  check(payment_method in ('cash','card','transfer','check','online','other'))
);
create index if not exists idx_invoice_refunds_org_paid on invoice_refunds(organization_id,paid_at);
create index if not exists idx_invoice_refunds_invoice on invoice_refunds(organization_id,invoice_id,paid_at);
grant select,insert on invoice_refunds to aurion_runtime;
alter table invoice_refunds enable row level security;
drop policy if exists tenant_isolation on invoice_refunds;
create policy tenant_isolation on invoice_refunds
  using(organization_id=aurion_tenant_org() or pg_has_role(current_user,'aurion_admin','member'))
  with check(organization_id=aurion_tenant_org() or pg_has_role(current_user,'aurion_admin','member'));

create or replace function aurion_guard_issued_document_immutable() returns trigger language plpgsql as $$
declare
  mutable_keys text[] := array[
    'status','payment_status','amount_paid','paid_at','sent_at','updated_at','next_reminder_at',
    'reminder_count','last_reminder_at','reminder_pause_until','structured_invoice','electronic_status',
    'electronic_error','electronic_sent_at','electronic_response','delivery_status','delivery_error'
  ];
begin
  if old.document_type='credit_note' and lower(coalesce(old.status,'')) not in ('draft','brouillon')
     and lower(coalesce(new.status,'')) in ('canceled','cancelled','annulé','annule','void','deleted') then
    raise exception 'ISSUED_CREDIT_NOTE_IMMUTABLE: issued credit notes cannot be canceled' using errcode='55000';
  end if;
  if old.document_type in ('invoice','credit_note') and lower(coalesce(old.status,'')) not in ('draft','brouillon')
     and (to_jsonb(old)-mutable_keys) is distinct from (to_jsonb(new)-mutable_keys) then
    raise exception 'ISSUED_DOCUMENT_IMMUTABLE: issue a credit note to correct this document' using errcode='55000';
  end if;
  return new;
end $$;
drop trigger if exists trg_issued_document_immutable on quotes;
create trigger trg_issued_document_immutable before update on quotes
  for each row execute function aurion_guard_issued_document_immutable();

create or replace function aurion_guard_issued_document_delete() returns trigger language plpgsql as $$
begin
  if old.document_type in ('invoice','credit_note') and lower(coalesce(old.status,'')) not in ('draft','brouillon') then
    raise exception 'ISSUED_DOCUMENT_IMMUTABLE: emitted documents are never deleted' using errcode='55000';
  end if;
  return old;
end $$;
drop trigger if exists trg_issued_document_delete on quotes;
create trigger trg_issued_document_delete before delete on quotes
  for each row execute function aurion_guard_issued_document_delete();

create or replace function aurion_guard_issued_document_items() returns trigger language plpgsql as $$
declare doc record; target_id uuid;
begin
  target_id:=case when tg_op='DELETE' then old.quote_id else new.quote_id end;
  select document_type,status into doc from quotes where id=target_id;
  if found and doc.document_type in ('invoice','credit_note') and lower(coalesce(doc.status,'')) not in ('draft','brouillon') then
    raise exception 'ISSUED_DOCUMENT_ITEMS_IMMUTABLE: issue a credit note to correct this document' using errcode='55000';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;
drop trigger if exists trg_issued_document_items_immutable on quote_items;
create trigger trg_issued_document_items_immutable before insert or update or delete on quote_items
  for each row execute function aurion_guard_issued_document_items();

create or replace function aurion_validate_credit_note() returns trigger language plpgsql as $$
declare invoice quotes%rowtype; already numeric(12,2);
begin
  if new.document_type<>'credit_note' or lower(coalesce(new.status,'')) in ('draft','brouillon') then return new; end if;
  if new.reverses_document_id is null then raise exception 'CREDIT_NOTE_SOURCE_REQUIRED' using errcode='23514'; end if;
  select * into invoice from quotes where id=new.reverses_document_id and organization_id=new.organization_id for update;
  if not found or invoice.document_type<>'invoice' then raise exception 'CREDIT_NOTE_SOURCE_INVALID' using errcode='23514'; end if;
  if invoice.activity_id is distinct from new.activity_id then raise exception 'CREDIT_NOTE_ACTIVITY_MISMATCH' using errcode='23514'; end if;
  select coalesce(sum(total_ttc),0) into already from quotes
   where organization_id=new.organization_id and reverses_document_id=new.reverses_document_id
     and document_type='credit_note' and id<>new.id and lower(coalesce(status,'')) not in ('draft','brouillon','canceled','cancelled','annulé','annule','void','deleted');
  if new.total_ttc<=0 or already+new.total_ttc>invoice.total_ttc+0.005 then
    raise exception 'CREDIT_NOTE_EXCEEDS_INVOICE' using errcode='23514';
  end if;
  return new;
end $$;
drop trigger if exists trg_credit_note_validate on quotes;
create trigger trg_credit_note_validate before insert or update of document_type,status,total_ttc,reverses_document_id on quotes
  for each row execute function aurion_validate_credit_note();

create or replace function aurion_validate_invoice_refund() returns trigger language plpgsql as $$
declare inv quotes%rowtype; cn quotes%rowtype; credit_total numeric(12,2); refunded numeric(12,2);
begin
  select * into inv from quotes where id=new.invoice_id and organization_id=new.organization_id for update;
    if not found or inv.document_type<>'invoice' then
      raise exception 'REFUND_INVOICE_INVALID' using errcode='23514';
    end if;
  select * into cn from quotes where id=new.credit_note_id and organization_id=new.organization_id;
    if not found or cn.document_type<>'credit_note'
     or cn.reverses_document_id<>inv.id or lower(coalesce(cn.status,'')) in ('draft','canceled','cancelled','annulé','annule','void','deleted') then
    raise exception 'REFUND_CREDIT_NOTE_INVALID' using errcode='23514';
  end if;
  select coalesce(sum(total_ttc),0) into credit_total from quotes where organization_id=new.organization_id
    and reverses_document_id=inv.id and document_type='credit_note'
    and lower(coalesce(status,'')) not in ('draft','brouillon','canceled','cancelled','annulé','annule','void','deleted');
  select coalesce(sum(amount),0) into refunded from invoice_refunds where organization_id=new.organization_id
    and credit_note_id=new.credit_note_id and id<>new.id;
  if refunded+new.amount>cn.total_ttc+0.005 or new.amount>credit_total+0.005 then
    raise exception 'REFUND_EXCEEDS_CREDIT_NOTE' using errcode='23514';
  end if;
  return new;
end $$;
drop trigger if exists trg_invoice_refund_validate on invoice_refunds;
create trigger trg_invoice_refund_validate before insert or update on invoice_refunds
  for each row execute function aurion_validate_invoice_refund();

create or replace function aurion_invoice_amount_due(invoice_id uuid) returns numeric
language sql stable as $$
  select greatest(0::numeric,coalesce(q.total_ttc,0)
    +coalesce((select sum(ir.penalty_amount) from invoice_reminders ir where ir.quote_id=q.id and ir.organization_id=q.organization_id),0)
    -coalesce(q.amount_paid,0)
    -coalesce((select sum(cn.total_ttc) from quotes cn where cn.organization_id=q.organization_id
      and cn.reverses_document_id=q.id and cn.document_type='credit_note'
      and lower(coalesce(cn.status,'')) not in ('draft','brouillon','canceled','cancelled','annulé','annule','void','deleted')),0))
  from quotes q where q.id=invoice_id and q.document_type='invoice'
$$;

create or replace function aurion_guard_invoice_refund_history() returns trigger language plpgsql as $$
begin
  raise exception 'REFUND_HISTORY_IMMUTABLE: refunds cannot be edited or deleted' using errcode='55000';
end $$;
drop trigger if exists trg_invoice_refund_history_immutable on invoice_refunds;
create trigger trg_invoice_refund_history_immutable before update or delete on invoice_refunds
  for each row execute function aurion_guard_invoice_refund_history();
