-- Repair 45 — Paperless Phase 3: issue a חשבון עסקה from דוחות חיוב.
-- Columns, duplicate-protection claim RPC, guard triggers, private Storage bucket.
-- Applied via the Management API (UTF-8 Node script) — never through a shell variable.

-- ── 1. Columns on billing_events ──────────────────────────────────────────
alter table public.billing_events
  add column if not exists paperless_issue_status text null,
  add column if not exists paperless_issue_started_at timestamptz null,
  add column if not exists paperless_document_id text null,
  add column if not exists paperless_pdf_path text null,
  add column if not exists paperless_issue_error text null;

alter table public.billing_events drop constraint if exists billing_events_paperless_issue_status_check;
alter table public.billing_events
  add constraint billing_events_paperless_issue_status_check
  check (paperless_issue_status is null or paperless_issue_status in ('issuing', 'issued', 'failed', 'unknown'));

-- ── 2. Guard trigger: who may touch the paperless_* columns, and protect events mid-issue ──
-- • paperless_* columns change only through the claim RPC (flag bhr.paperless_rpc) or the service role
--   (the paperless-invoice edge function) / system (no auth.uid()).
-- • an event whose issue is 'issuing' or 'unknown' cannot be deleted or re-amounted by anyone.
create or replace function public.bhr_guard_paperless_event()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_ok boolean;
begin
  v_ok := coalesce(current_setting('bhr.paperless_rpc', true), '') = '1'
          or coalesce(auth.role(), '') = 'service_role'
          or auth.uid() is null;

  if tg_op = 'DELETE' then
    if coalesce(old.paperless_issue_status, '') in ('issuing', 'unknown') then
      raise exception 'paperless_issue_pending' using errcode = 'P0001',
        hint = 'אירוע חיוב עם הפקה בפייפרלס בתהליך או לא ודאית אינו ניתן למחיקה';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if (new.paperless_issue_status is not null or new.paperless_issue_started_at is not null
        or new.paperless_document_id is not null or new.paperless_pdf_path is not null
        or new.paperless_issue_error is not null) and not v_ok then
      raise exception 'paperless_columns_server_only' using errcode = '42501';
    end if;
    return new;
  end if;

  -- UPDATE
  if (new.paperless_issue_status, new.paperless_issue_started_at, new.paperless_document_id,
      new.paperless_pdf_path, new.paperless_issue_error)
     is distinct from
     (old.paperless_issue_status, old.paperless_issue_started_at, old.paperless_document_id,
      old.paperless_pdf_path, old.paperless_issue_error)
     and not v_ok then
    raise exception 'paperless_columns_server_only' using errcode = '42501';
  end if;
  if coalesce(old.paperless_issue_status, '') in ('issuing', 'unknown') and new.amount is distinct from old.amount then
    raise exception 'paperless_issue_pending' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.bhr_guard_paperless_event() from public, anon, authenticated;

drop trigger if exists trg_billing_events_guard_paperless on public.billing_events;
create trigger trg_billing_events_guard_paperless
  before insert or update or delete on public.billing_events
  for each row execute function public.bhr_guard_paperless_event();

-- ── 3. Claim RPC — the duplicate guard (Paperless sUniqueID only protects for one minute) ──
create or replace function public.bhr_claim_paperless_issue(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.billing_events%rowtype;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'paperless_claim_forbidden' using errcode = '42501';
  end if;
  select * into v from public.billing_events where id = p_event_id for update;
  if not found then
    raise exception 'paperless_claim_not_found' using errcode = 'P0002';
  end if;
  if v.status = 'cancelled' then
    raise exception 'paperless_claim_cancelled' using errcode = 'P0001';
  end if;
  if v.invoice_number is not null and btrim(v.invoice_number) <> '' then
    raise exception 'paperless_claim_has_invoice' using errcode = 'P0001';
  end if;
  if v.paperless_issue_status is not null and v.paperless_issue_status <> 'failed' then
    raise exception 'paperless_claim_busy:%', v.paperless_issue_status using errcode = 'P0001';
  end if;
  perform set_config('bhr.paperless_rpc', '1', true);
  update public.billing_events
     set paperless_issue_status = 'issuing',
         paperless_issue_started_at = now(),
         paperless_issue_error = null
   where id = p_event_id;
  return jsonb_build_object('claimed', true, 'event_id', p_event_id);
end;
$$;
revoke all on function public.bhr_claim_paperless_issue(uuid) from public, anon, authenticated, service_role;
grant execute on function public.bhr_claim_paperless_issue(uuid) to authenticated;

-- ── 4. Private Storage bucket for the issued PDFs: admin read only, writes by service role only ──
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('paperless-invoices', 'paperless-invoices', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf'];

drop policy if exists pi_read_admin on storage.objects;
create policy pi_read_admin on storage.objects for select
  using (bucket_id = 'paperless-invoices' and public.current_user_role() = 'admin');
-- No insert/update/delete policy: only the service role (edge function, RLS bypass) can write.

-- ── save_transaction_with_events (Repair 45: protect events with a Paperless issue) ──
CREATE OR REPLACE FUNCTION public.save_transaction_with_events(p_mode text, p_id uuid, p_payload jsonb, p_events jsonb, p_flip_to_bill boolean, p_work_end_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_txn_id uuid;
  v_my_name text;
  v_my_role text;
  v_new_service_lead text;
  v_old_service_lead text;
  v_authorized boolean;
begin
  if p_mode not in ('insert', 'update') then
    raise exception 'invalid mode: %', p_mode using errcode = '22023';
  end if;

  v_my_role := public.current_user_role();
  v_my_name := public.current_user_full_name();
  v_new_service_lead := p_payload->>'service_lead';

  if p_mode = 'update' then
    if p_id is null then
      raise exception 'p_id is required for update mode' using errcode = '22023';
    end if;

    select service_lead into v_old_service_lead
      from transactions where id = p_id;
    if not found then
      raise exception 'transaction % not found', p_id using errcode = 'P0002';
    end if;

    -- Mirrors transactions_full_access: USING (old row) AND WITH CHECK (new row).
    v_authorized :=
      (v_my_role in ('admin', 'administration') or v_old_service_lead = v_my_name)
      and (v_my_role in ('admin', 'administration') or v_new_service_lead = v_my_name);
  else
    -- Mirrors transactions_full_access WITH CHECK for a freshly inserted row.
    v_authorized := v_my_role in ('admin', 'administration') or v_new_service_lead = v_my_name;
  end if;

  if not v_authorized then
    raise exception 'not authorized to save this transaction' using errcode = '42501';
  end if;

  if p_mode = 'update' then
    v_txn_id := p_id;

    update transactions set
      kind               = case when p_payload ? 'kind' then p_payload->>'kind' else kind end,
      client_id          = case when p_payload ? 'client_id' then nullif(p_payload->>'client_id','')::uuid else client_id end,
      client_name        = case when p_payload ? 'client_name' then p_payload->>'client_name' else client_name end,
      service_type       = case when p_payload ? 'service_type' then p_payload->>'service_type' else service_type end,
      service_type_id    = case when p_payload ? 'service_type_id' then nullif(p_payload->>'service_type_id','')::uuid else service_type_id end,
      service_lead       = case when p_payload ? 'service_lead' then p_payload->>'service_lead' else service_lead end,
      entry_date         = case when p_payload ? 'entry_date' then nullif(p_payload->>'entry_date','')::date else entry_date end,
      billing_month      = case when p_payload ? 'billing_month' then (p_payload->>'billing_month')::int else billing_month end,
      billing_year       = case when p_payload ? 'billing_year' then (p_payload->>'billing_year')::int else billing_year end,
      close_date         = case when p_payload ? 'close_date' then nullif(p_payload->>'close_date','')::date else close_date end,
      closing_month      = case when p_payload ? 'closing_month' then (p_payload->>'closing_month')::int else closing_month end,
      closing_year       = case when p_payload ? 'closing_year' then (p_payload->>'closing_year')::int else closing_year end,
      work_start_date    = case when p_payload ? 'work_start_date' then nullif(p_payload->>'work_start_date','')::date else work_start_date end,
      work_end_date      = case when p_payload ? 'work_end_date' then nullif(p_payload->>'work_end_date','')::date else work_end_date end,
      warranty_end_date  = case when p_payload ? 'warranty_end_date' then nullif(p_payload->>'warranty_end_date','')::date else warranty_end_date end,
      notes              = case when p_payload ? 'notes' then p_payload->>'notes' else notes end,
      custom_fields      = case when p_payload ? 'custom_fields' then p_payload->'custom_fields' else custom_fields end,
      supplier_id        = case when p_payload ? 'supplier_id' then nullif(p_payload->>'supplier_id','')::uuid else supplier_id end,
      supplier_percent   = case when p_payload ? 'supplier_percent' then (p_payload->>'supplier_percent')::numeric else supplier_percent end,
      position_name      = case when p_payload ? 'position_name' then p_payload->>'position_name' else position_name end,
      candidate_name     = case when p_payload ? 'candidate_name' then p_payload->>'candidate_name' else candidate_name end,
      commission_percent = case when p_payload ? 'commission_percent' then (p_payload->>'commission_percent')::numeric else commission_percent end,
      salary             = case when p_payload ? 'salary' then (p_payload->>'salary')::numeric else salary end,
      net_invoice_amount = case when p_payload ? 'net_invoice_amount' then (p_payload->>'net_invoice_amount')::numeric else net_invoice_amount end,
      commission_amount  = case when p_payload ? 'commission_amount' then (p_payload->>'commission_amount')::numeric else commission_amount end,
      needs_approval     = case when p_payload ? 'needs_approval' then (p_payload->>'needs_approval')::boolean else needs_approval end,
      created_by         = case when p_payload ? 'created_by' then nullif(p_payload->>'created_by','')::uuid else created_by end,
      approved_by        = case when p_payload ? 'approved_by' then nullif(p_payload->>'approved_by','')::uuid else approved_by end,
      approved_at        = case when p_payload ? 'approved_at' then nullif(p_payload->>'approved_at','')::timestamptz else approved_at end,
      period_start       = case when p_payload ? 'period_start' then nullif(p_payload->>'period_start','')::date else period_start end,
      period_end         = case when p_payload ? 'period_end' then nullif(p_payload->>'period_end','')::date else period_end end,
      hours_total        = case when p_payload ? 'hours_total' then (p_payload->>'hours_total')::numeric else hours_total end,
      hourly_rate_used   = case when p_payload ? 'hourly_rate_used' then (p_payload->>'hourly_rate_used')::numeric else hourly_rate_used end
    where id = v_txn_id;
  else
    insert into transactions (
      kind, client_id, client_name, service_type, service_type_id, service_lead,
      entry_date, billing_month, billing_year, close_date, closing_month, closing_year,
      work_start_date, work_end_date, warranty_end_date, notes, custom_fields,
      supplier_id, supplier_percent, position_name, candidate_name,
      commission_percent, salary, net_invoice_amount, commission_amount,
      needs_approval, created_by, approved_by, approved_at,
      period_start, period_end, hours_total, hourly_rate_used
    ) values (
      p_payload->>'kind',
      nullif(p_payload->>'client_id','')::uuid,
      p_payload->>'client_name',
      p_payload->>'service_type',
      nullif(p_payload->>'service_type_id','')::uuid,
      p_payload->>'service_lead',
      nullif(p_payload->>'entry_date','')::date,
      (p_payload->>'billing_month')::int,
      (p_payload->>'billing_year')::int,
      nullif(p_payload->>'close_date','')::date,
      (p_payload->>'closing_month')::int,
      (p_payload->>'closing_year')::int,
      nullif(p_payload->>'work_start_date','')::date,
      nullif(p_payload->>'work_end_date','')::date,
      nullif(p_payload->>'warranty_end_date','')::date,
      p_payload->>'notes',
      coalesce(p_payload->'custom_fields', '{}'::jsonb),
      nullif(p_payload->>'supplier_id','')::uuid,
      (p_payload->>'supplier_percent')::numeric,
      p_payload->>'position_name',
      p_payload->>'candidate_name',
      (p_payload->>'commission_percent')::numeric,
      (p_payload->>'salary')::numeric,
      (p_payload->>'net_invoice_amount')::numeric,
      (p_payload->>'commission_amount')::numeric,
      coalesce((p_payload->>'needs_approval')::boolean, false),
      nullif(p_payload->>'created_by','')::uuid,
      nullif(p_payload->>'approved_by','')::uuid,
      nullif(p_payload->>'approved_at','')::timestamptz,
      nullif(p_payload->>'period_start','')::date,
      nullif(p_payload->>'period_end','')::date,
      (p_payload->>'hours_total')::numeric,
      (p_payload->>'hourly_rate_used')::numeric
    )
    returning id into v_txn_id;
  end if;

  -- Billing events: mirrors upsertBillingEvents() in billingEvents.ts —
  -- delete only events that haven't progressed (pending/to_bill), then
  -- insert the provided drafts except any event_index a billed/paid/
  -- cancelled row already occupies (so locked events are never touched).
  -- Repair 45: an event with a Paperless issue in progress / unknown / done is never deleted by a deal save.
  delete from billing_events
    where transaction_id = v_txn_id
      and status in ('pending', 'to_bill')
      and coalesce(paperless_issue_status, '') not in ('issuing', 'unknown', 'issued');

  if jsonb_array_length(coalesce(p_events, '[]'::jsonb)) > 0 then
    insert into billing_events (
      transaction_id, event_index, amount, description, billing_date,
      status, invoice_number, payment_date, receipt_number,
      advance_applied, supplier_amount,
      invoice_sent, invoice_send_date, invoice_send_date_is_manual
    )
    select
      v_txn_id,
      (e->>'event_index')::int,
      (e->>'amount')::numeric,
      e->>'description',
      nullif(e->>'billing_date','')::date,
      coalesce(e->>'status', 'pending'),
      nullif(e->>'invoice_number',''),
      nullif(e->>'payment_date','')::date,
      nullif(e->>'receipt_number',''),
      coalesce((e->>'advance_applied')::numeric, 0),
      coalesce((e->>'supplier_amount')::numeric, 0),
      coalesce((e->>'invoice_sent')::boolean, false),
      nullif(e->>'invoice_send_date','')::date,
      coalesce((e->>'invoice_send_date_is_manual')::boolean, false)
    from jsonb_array_elements(p_events) as e
    where not exists (
      select 1 from billing_events be
      where be.transaction_id = v_txn_id
        and be.event_index = (e->>'event_index')::int
    );
  end if;

  -- Auto-flip pending -> to_bill for past-dated events when approved.
  if p_flip_to_bill then
    update billing_events
      set status = 'to_bill'
      where transaction_id = v_txn_id
        and status = 'pending'
        and billing_date <= current_date;
  end if;

  -- Cancel future billing events when work_end_date is set.
  if p_work_end_date is not null then
    update billing_events
      set status = 'cancelled'
      where transaction_id = v_txn_id
        and status in ('pending', 'to_bill')
        and coalesce(paperless_issue_status, '') not in ('issuing', 'unknown', 'issued')
        and billing_date > p_work_end_date;
  end if;

  return v_txn_id;
end;
$function$
;

-- ── bhr_apply_placement_status (Repair 45: never auto-cancel an event with a Paperless issue) ──
CREATE OR REPLACE FUNCTION public.bhr_apply_placement_status(p_id uuid, p_status text, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_t          public.transactions%rowtype;
  v_svc        text;
  v_approved   boolean;
  v_orig       numeric;
  v_new_net    numeric;
  v_kept       jsonb;
  v_cancelled  jsonb;
  v_warnings   jsonb;
  v_restored   jsonb;
  v_today      date := current_date;
begin
  select * into v_t from public.transactions where id = p_id for update;
  if not found then
    raise exception 'placement_not_found' using errcode = 'P0002';
  end if;
  v_approved := (v_t.approved_at is not null) or not coalesce(v_t.needs_approval, false);

  perform set_config('bhr.placement_rpc', '1', true);

  -- ── mark לא הושלמה ───────────────────────────────────────────────────────
  if p_status = 'not_completed' then
    select coalesce((select name from public.service_types where id = v_t.service_type_id), v_t.service_type) into v_svc;
    if v_svc is distinct from 'גיוס' then
      raise exception 'placement_not_giyus' using errcode = '22023';
    end if;
    if p_date is null or (v_t.entry_date is not null and p_date < v_t.entry_date) then
      raise exception 'placement_bad_date' using errcode = '22023';
    end if;

    v_orig := v_t.net_invoice_amount;
    if v_t.placement_status = 'not_completed' then
      if v_t.placement_status_date = p_date then
        return jsonb_build_object('noop', true, 'status', 'not_completed', 'date', p_date,
                                  'new_net', v_t.net_invoice_amount, 'original_net', v_t.placement_original_net,
                                  'kept', '[]'::jsonb, 'cancelled', '[]'::jsonb, 'warnings', '[]'::jsonb);
      end if;
      -- a different date: restore what the previous date cancelled, then re-apply from the original
      v_orig := coalesce(v_t.placement_original_net, v_t.net_invoice_amount);
      update public.billing_events be
         set status = case
               when be.receipt_number is not null and btrim(be.receipt_number) <> '' then 'paid'
               when be.invoice_number is not null and btrim(be.invoice_number) <> '' then 'billed'
               when v_approved and be.billing_date is not null and be.billing_date <= v_today then 'to_bill'
               else 'pending' end,
             cancelled_reason = null
       where be.transaction_id = p_id and be.status = 'cancelled' and be.cancelled_reason = 'placement_not_completed';
    end if;

    -- events that survive: planned date <= p_date (owed even if not invoiced yet)
    -- events after the date (or undated): cancelled — unless a document was already issued
    with live as (
      select be.*,
             (be.billing_date is not null and be.billing_date <= p_date) as by_date,
             ((be.invoice_number is not null and btrim(be.invoice_number) <> '')
              or (be.receipt_number is not null and btrim(be.receipt_number) <> '')
              or be.status in ('billed', 'paid')
              or coalesce(be.paperless_issue_status, '') in ('issuing', 'unknown', 'issued')) as has_doc
        from public.billing_events be
       where be.transaction_id = p_id and be.status <> 'cancelled'
    ), cx as (
      update public.billing_events be
         set status = 'cancelled', cancelled_reason = 'placement_not_completed'
        from live
       where be.id = live.id and not live.by_date and not live.has_doc
      returning be.id
    )
    select
      coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'event_index', l.event_index, 'description', l.description,
                'amount', l.amount, 'billing_date', l.billing_date, 'status', l.status) order by l.event_index)
                from live l where l.id not in (select id from cx)), '[]'::jsonb),
      coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'event_index', l.event_index, 'description', l.description,
                'amount', l.amount, 'billing_date', l.billing_date, 'status', l.status) order by l.event_index)
                from live l where l.id in (select id from cx)), '[]'::jsonb),
      coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'event_index', l.event_index, 'description', l.description,
                'amount', l.amount, 'billing_date', l.billing_date, 'status', l.status, 'code', 'issued_after_status_date') order by l.event_index)
                from live l where not l.by_date and l.has_doc), '[]'::jsonb)
      into v_kept, v_cancelled, v_warnings;

    select coalesce(sum(amount), 0) into v_new_net
      from public.billing_events where transaction_id = p_id and status <> 'cancelled';

    update public.transactions
       set placement_status = 'not_completed',
           placement_status_date = p_date,
           placement_original_net = v_orig,
           net_invoice_amount = v_new_net,
           custom_fields = case when custom_fields ? 'net_invoice_amount'
                                then jsonb_set(custom_fields, '{net_invoice_amount}', to_jsonb(v_new_net))
                                else custom_fields end
     where id = p_id;

    return jsonb_build_object('noop', false, 'status', 'not_completed', 'date', p_date,
                              'original_net', v_orig, 'new_net', v_new_net,
                              'kept', v_kept, 'cancelled', v_cancelled, 'warnings', v_warnings);
  end if;

  -- ── back to פעילה ────────────────────────────────────────────────────────
  if v_t.placement_status = 'active' then
    return jsonb_build_object('noop', true, 'status', 'active', 'date', null,
                              'new_net', v_t.net_invoice_amount, 'original_net', null,
                              'restored', '[]'::jsonb, 'warnings', '[]'::jsonb);
  end if;

  with r as (
    update public.billing_events be
       set status = case
             when be.receipt_number is not null and btrim(be.receipt_number) <> '' then 'paid'
             when be.invoice_number is not null and btrim(be.invoice_number) <> '' then 'billed'
             when v_approved and be.billing_date is not null and be.billing_date <= v_today then 'to_bill'
             else 'pending' end,
           cancelled_reason = null
     where be.transaction_id = p_id and be.status = 'cancelled' and be.cancelled_reason = 'placement_not_completed'
    returning be.id, be.event_index, be.description, be.amount, be.billing_date, be.status
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'event_index', r.event_index, 'description', r.description,
           'amount', r.amount, 'billing_date', r.billing_date, 'status', r.status) order by r.event_index), '[]'::jsonb)
    into v_restored from r;

  v_new_net := coalesce(v_t.placement_original_net, v_t.net_invoice_amount);
  update public.transactions
     set placement_status = 'active',
         placement_status_date = null,
         placement_original_net = null,
         net_invoice_amount = v_new_net,
         custom_fields = case when custom_fields ? 'net_invoice_amount'
                              then jsonb_set(custom_fields, '{net_invoice_amount}', to_jsonb(v_new_net))
                              else custom_fields end
   where id = p_id;

  return jsonb_build_object('noop', false, 'status', 'active', 'date', null,
                            'original_net', v_t.placement_original_net, 'new_net', v_new_net,
                            'restored', v_restored, 'warnings', '[]'::jsonb);
end;
$function$
;

-- Grants of the two re-created functions are unchanged by CREATE OR REPLACE.
