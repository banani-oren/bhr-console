-- Repair 59 (2026-12-09): "לא הושלמה" must never cancel a billing event whose Paperless issue is issuing / unknown / issued.
-- Apply ONLY with the UTF-8-safe runner (scripts/r59/apply.mjs → Management API).
--
-- Root cause: Repair 48 (20261205_2_repair48_fallen_net_sync.sql) re-created bhr_apply_placement_status from the
-- Repair 40 body, dropping the Repair 45 line "or coalesce(be.paperless_issue_status,'') in ('issuing','unknown','issued')"
-- from has_doc → an unknown/issuing bill event (no invoice number yet) was cancelled by a fall.
--
-- Fix: ONE predicate, bhr_billing_event_protected(billing_events). An event is PROTECTED (never auto-cancelled by a
-- fall; kept + warning issued_after_status_date in the result/dry run) when ANY holds:
--   invoice_number set · receipt_number set · paperless_issue_status in (issuing, unknown, issued)
--   · paperless_receipt_status in (issuing, unknown, issued) (Repair 56) · status billed/paid (Repair 40, kept as-is).
-- The rest of bhr_apply_placement_status is the Repair 48 body unchanged (dry run, reversal, resync, the cancelled
-- reason placement_not_completed). Warnings now also carry paperless_unknown + both paperless statuses (UI wording).
-- Reversal restores only rows tagged placement_not_completed; a protected row is never tagged, so it is untouched and
-- stays counted in the net (Σ non-cancelled events) — consistent with the Repair 48 trigger and the resync.

create or replace function public.bhr_billing_event_protected(be public.billing_events)
returns boolean
language sql
immutable
set search_path to 'public'
as $fn$
  select (be.invoice_number is not null and btrim(be.invoice_number) <> '')
      or (be.receipt_number is not null and btrim(be.receipt_number) <> '')
      or coalesce(be.paperless_issue_status, '') in ('issuing', 'unknown', 'issued')
      or coalesce(be.paperless_receipt_status, '') in ('issuing', 'unknown', 'issued')
      or coalesce(be.status, '') in ('billed', 'paid')
$fn$;
comment on function public.bhr_billing_event_protected(public.billing_events) is
  'Repair 59: THE protected-event predicate — a placement fall never cancels such an event (kept + issued_after_status_date).';
revoke all on function public.bhr_billing_event_protected(public.billing_events) from public, anon, authenticated;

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
        -- Repair 48: same status + date is a no-op ONLY when the net already equals the live events.
        -- A stale net (a surviving event was hand-deleted) is re-synced here, on the sanctioned path.
        select coalesce(sum(amount), 0) into v_new_net
          from public.billing_events where transaction_id = p_id and status <> 'cancelled';
        if v_new_net is not distinct from v_t.net_invoice_amount then
          return jsonb_build_object('noop', true, 'status', 'not_completed', 'date', p_date,
                                    'new_net', v_t.net_invoice_amount, 'original_net', v_t.placement_original_net,
                                    'kept', '[]'::jsonb, 'cancelled', '[]'::jsonb, 'warnings', '[]'::jsonb);
        end if;
        update public.transactions
           set net_invoice_amount = v_new_net,
               custom_fields = case when custom_fields ? 'net_invoice_amount'
                                    then jsonb_set(custom_fields, '{net_invoice_amount}', to_jsonb(v_new_net))
                                    else custom_fields end
         where id = p_id;
        return jsonb_build_object('noop', false, 'resynced', true, 'status', 'not_completed', 'date', p_date,
                                  'original_net', v_t.placement_original_net, 'old_net', v_t.net_invoice_amount, 'new_net', v_new_net,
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
    -- events after the date (or undated): cancelled — unless PROTECTED (Repair 59: bhr_billing_event_protected)
    with live as (
      select be.*,
             (be.billing_date is not null and be.billing_date <= p_date) as by_date,
             public.bhr_billing_event_protected(be) as has_doc,
             (coalesce(be.paperless_issue_status, '') = 'unknown' or coalesce(be.paperless_receipt_status, '') = 'unknown') as pl_unknown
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
                'amount', l.amount, 'billing_date', l.billing_date, 'status', l.status, 'code', 'issued_after_status_date',
                'paperless_unknown', l.pl_unknown, 'paperless_issue_status', l.paperless_issue_status,
                'paperless_receipt_status', l.paperless_receipt_status) order by l.event_index)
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
