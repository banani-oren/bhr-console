-- Repair 40 (2026-11-28): placement status for גיוס deals (פעילה / לא הושלמה).
-- Apply ONLY with the UTF-8-safe runner (node fetch to the Management API).
--
-- ⚠️ save_transaction_with_events deliberately does NOT carry these columns (see CLAUDE.md,
--    "Repair 40 exception"): the status changes only through set_placement_status(), so a
--    dialog save can never overwrite it. A BEFORE trigger enforces that for every writer.

-- 1. Columns ---------------------------------------------------------------
alter table public.transactions
  add column if not exists placement_status text not null default 'active',
  add column if not exists placement_status_date date,
  add column if not exists placement_original_net numeric;

alter table public.transactions drop constraint if exists transactions_placement_status_check;
alter table public.transactions
  add constraint transactions_placement_status_check check (placement_status in ('active', 'not_completed'));

alter table public.transactions drop constraint if exists transactions_placement_status_date_check;
alter table public.transactions
  add constraint transactions_placement_status_date_check
  check ((placement_status = 'not_completed') = (placement_status_date is not null));

comment on column public.transactions.placement_status is 'גיוס placement status: active (default) / not_completed. Written ONLY by set_placement_status().';
comment on column public.transactions.placement_status_date is 'Date the placement was marked לא הושלמה (NULL while active).';
comment on column public.transactions.placement_original_net is 'net_invoice_amount captured when the deal was marked not_completed; restored on reversal.';

alter table public.billing_events add column if not exists cancelled_reason text;
comment on column public.billing_events.cancelled_reason is 'Why the event was cancelled automatically. placement_not_completed = cancelled by set_placement_status() and restored by its reversal; NULL = cancelled by hand / work_end_date.';

-- 2. Guard: the three columns change only through set_placement_status() ----
create or replace function public.bhr_guard_placement_status()
returns trigger
language plpgsql
as $fn$
begin
  if coalesce(current_setting('bhr.placement_rpc', true), '') = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.placement_status <> 'active' or new.placement_status_date is not null or new.placement_original_net is not null then
      raise exception 'placement_status_rpc_only' using errcode = '42501';
    end if;
  elsif new.placement_status is distinct from old.placement_status
     or new.placement_status_date is distinct from old.placement_status_date
     or new.placement_original_net is distinct from old.placement_original_net then
    raise exception 'placement_status_rpc_only' using errcode = '42501';
  end if;
  return new;
end;
$fn$;
revoke all on function public.bhr_guard_placement_status() from public, anon, authenticated, service_role;

drop trigger if exists trg_transactions_guard_placement on public.transactions;
create trigger trg_transactions_guard_placement
  before insert or update on public.transactions
  for each row execute function public.bhr_guard_placement_status();

-- 3. The apply step (internal; wrapped by set_placement_status for dry-run) --
create or replace function public.bhr_apply_placement_status(p_id uuid, p_status text, p_date date)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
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
              or be.status in ('billed', 'paid')) as has_doc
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
$fn$;
revoke all on function public.bhr_apply_placement_status(uuid, text, date) from public, anon, authenticated, service_role;

-- 4. The public RPC --------------------------------------------------------
create or replace function public.set_placement_status(
  p_transaction_id uuid, p_status text, p_date date default null, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_result jsonb;
begin
  if coalesce(public.current_user_role(), '') not in ('admin', 'administration') then
    raise exception 'placement_forbidden' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'not_completed') then
    raise exception 'placement_bad_status' using errcode = '22023';
  end if;

  if not p_dry_run then
    return public.bhr_apply_placement_status(p_transaction_id, p_status, p_date);
  end if;

  -- Dry run: do the real work inside a sub-transaction, keep the result, roll everything back.
  begin
    v_result := public.bhr_apply_placement_status(p_transaction_id, p_status, p_date);
    raise exception 'dry run rollback' using errcode = 'BHR01';
  exception when sqlstate 'BHR01' then
    null;
  end;
  return v_result || jsonb_build_object('dry_run', true);
end;
$fn$;
revoke all on function public.set_placement_status(uuid, text, date, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_placement_status(uuid, text, date, boolean) to authenticated, service_role;

-- 5. my_deals: the recruiter sees the status (read-only), never the original net -------
create or replace function public.my_deals(p_id uuid default null)
returns setof jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', t.id, 'kind', t.kind, 'client_id', t.client_id, 'client_name', t.client_name,
    'position_name', t.position_name, 'candidate_name', t.candidate_name,
    'service_type', t.service_type, 'service_type_id', t.service_type_id,
    'salary', t.salary, 'commission_percent', t.commission_percent, 'service_lead', t.service_lead,
    'entry_date', t.entry_date, 'close_date', t.close_date,
    'closing_month', t.closing_month, 'closing_year', t.closing_year,
    'work_start_date', t.work_start_date, 'work_end_date', t.work_end_date,
    'warranty_end_date', t.warranty_end_date,
    'billing_month', t.billing_month, 'billing_year', t.billing_year,
    'period_start', t.period_start, 'period_end', t.period_end, 'hours_total', t.hours_total,
    'notes', t.notes, 'needs_approval', t.needs_approval, 'approved_at', t.approved_at,
    'approved_by', t.approved_by, 'created_by', t.created_by, 'created_at', t.created_at,
    'placement_status', t.placement_status, 'placement_status_date', t.placement_status_date,
    'custom_fields', coalesce(t.custom_fields, '{}'::jsonb) - 'net_invoice_amount' - 'commission_amount'
  )
  from public.transactions t
  where public.current_user_role() is not null
    and t.service_lead = public.current_user_full_name()
    and (p_id is null or t.id = p_id)
  order by t.entry_date desc nulls last, t.created_at desc;
$$;
revoke all on function public.my_deals(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_deals(uuid) to authenticated;
