-- Repair 56 — חשבונית מס/קבלה (Paperless iType 2) from the console after a payment arrived.
-- Receipt columns, claim / release RPCs, the guard trigger extended to them, "סגרתי בפייפרלס", kind='receipt' e-mails.
-- Applied via the Management API with a UTF-8 Node script (never through a shell variable — Hebrew).

-- ── 1. Columns on billing_events ──────────────────────────────────────────
alter table public.billing_events
  add column if not exists paperless_receipt_status text null,
  add column if not exists paperless_receipt_started_at timestamptz null,
  add column if not exists paperless_receipt_document_id text null,
  add column if not exists paperless_receipt_pdf_path text null,
  add column if not exists paperless_receipt_error text null,
  add column if not exists paperless_receipt_date date null,          -- the receipt document's date (issue day, Asia/Jerusalem); payment_date stays the date the money arrived
  add column if not exists paperless_receipt_payments jsonb null,     -- the payment lines the receipt was issued with (agorot, VAT included)
  add column if not exists paperless_bill_closed_manually_at timestamptz null; -- "סגרתי בפייפרלס": Oren closed the חשבון עסקה in Paperless himself

alter table public.billing_events drop constraint if exists billing_events_paperless_receipt_status_check;
alter table public.billing_events
  add constraint billing_events_paperless_receipt_status_check
  check (paperless_receipt_status is null or paperless_receipt_status in ('issuing', 'issued', 'failed', 'unknown'));

-- ── 2. Guard trigger: the receipt columns join the server-only set; an event whose receipt is in flight / unknown /
--       issued can be neither deleted nor re-amounted. (Repair 45 rules kept verbatim.)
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
    if coalesce(old.paperless_receipt_status, '') in ('issuing', 'unknown', 'issued') then
      raise exception 'paperless_receipt_locked' using errcode = 'P0001',
        hint = 'אירוע חיוב עם חשבונית מס/קבלה מפייפרלס אינו ניתן למחיקה';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if (new.paperless_issue_status is not null or new.paperless_issue_started_at is not null
        or new.paperless_document_id is not null or new.paperless_pdf_path is not null
        or new.paperless_issue_error is not null
        or new.paperless_receipt_status is not null or new.paperless_receipt_started_at is not null
        or new.paperless_receipt_document_id is not null or new.paperless_receipt_pdf_path is not null
        or new.paperless_receipt_error is not null or new.paperless_receipt_date is not null
        or new.paperless_receipt_payments is not null or new.paperless_bill_closed_manually_at is not null) and not v_ok then
      raise exception 'paperless_columns_server_only' using errcode = '42501';
    end if;
    return new;
  end if;

  -- UPDATE
  if (new.paperless_issue_status, new.paperless_issue_started_at, new.paperless_document_id,
      new.paperless_pdf_path, new.paperless_issue_error,
      new.paperless_receipt_status, new.paperless_receipt_started_at, new.paperless_receipt_document_id,
      new.paperless_receipt_pdf_path, new.paperless_receipt_error, new.paperless_receipt_date,
      new.paperless_receipt_payments, new.paperless_bill_closed_manually_at)
     is distinct from
     (old.paperless_issue_status, old.paperless_issue_started_at, old.paperless_document_id,
      old.paperless_pdf_path, old.paperless_issue_error,
      old.paperless_receipt_status, old.paperless_receipt_started_at, old.paperless_receipt_document_id,
      old.paperless_receipt_pdf_path, old.paperless_receipt_error, old.paperless_receipt_date,
      old.paperless_receipt_payments, old.paperless_bill_closed_manually_at)
     and not v_ok then
    raise exception 'paperless_columns_server_only' using errcode = '42501';
  end if;
  if coalesce(old.paperless_issue_status, '') in ('issuing', 'unknown') and new.amount is distinct from old.amount then
    raise exception 'paperless_issue_pending' using errcode = 'P0001';
  end if;
  if coalesce(old.paperless_receipt_status, '') in ('issuing', 'unknown', 'issued') and new.amount is distinct from old.amount then
    raise exception 'paperless_receipt_locked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.bhr_guard_paperless_event() from public, anon, authenticated;

-- ── 3. Claim RPC — the receipt duplicate guard (same pattern as Repair 45 D6) ──
create or replace function public.bhr_claim_paperless_receipt(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.billing_events%rowtype;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'receipt_claim_forbidden' using errcode = '42501';
  end if;
  select * into v from public.billing_events where id = p_event_id for update;
  if not found then
    raise exception 'receipt_claim_not_found' using errcode = 'P0002';
  end if;
  if v.status = 'cancelled' then
    raise exception 'receipt_claim_cancelled' using errcode = 'P0001';
  end if;
  if v.invoice_number is null or btrim(v.invoice_number) = '' then
    raise exception 'receipt_claim_no_invoice' using errcode = 'P0001';
  end if;
  if v.receipt_number is not null and btrim(v.receipt_number) <> '' then
    raise exception 'receipt_claim_has_receipt' using errcode = 'P0001';
  end if;
  if v.payment_date is null then
    raise exception 'receipt_claim_no_payment_date' using errcode = 'P0001';
  end if;
  if v.paperless_receipt_status is not null and v.paperless_receipt_status <> 'failed' then
    raise exception 'receipt_claim_busy:%', v.paperless_receipt_status using errcode = 'P0001';
  end if;
  perform set_config('bhr.paperless_rpc', '1', true);
  update public.billing_events
     set paperless_receipt_status = 'issuing',
         paperless_receipt_started_at = now(),
         paperless_receipt_error = null
   where id = p_event_id;
  return jsonb_build_object('claimed', true, 'event_id', p_event_id);
end;
$$;
revoke all on function public.bhr_claim_paperless_receipt(uuid) from public, anon, authenticated, service_role;
grant execute on function public.bhr_claim_paperless_receipt(uuid) to authenticated;

-- ── 4. "בטל הפקה" of a receipt (mirrors bhr_release_paperless_issue). Nothing is cancelled in Paperless — Oren cancels the
--       document there himself. Clears receipt_number + every receipt column; status recomputed (cancelled stays; the row
--       still has its חשבון עסקה → billed). payment_date is KEPT (Oren 2026-12-08 decision 3: the money did arrive — the row
--       returns to "ממתין להפקת חשבונית מס/קבלה" and can be issued again).
create or replace function public.bhr_release_paperless_receipt(p_event_id uuid, p_confirmed boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.billing_events%rowtype;
  v_client uuid;
  v_status text;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'receipt_release_forbidden' using errcode = '42501';
  end if;
  if p_confirmed is distinct from true then
    raise exception 'receipt_release_not_confirmed' using errcode = 'P0001';
  end if;
  select * into v from public.billing_events where id = p_event_id for update;
  if not found then
    raise exception 'receipt_release_not_found' using errcode = 'P0002';
  end if;
  if coalesce(v.paperless_receipt_status, '') not in ('issued', 'unknown', 'failed')
     and not (coalesce(v.paperless_receipt_status, '') = 'issuing'
              and coalesce(v.paperless_receipt_started_at, now()) < now() - interval '5 minutes') then
    raise exception 'receipt_release_nothing' using errcode = 'P0001';
  end if;

  select t.client_id into v_client from public.transactions t where t.id = v.transaction_id;

  if v.status = 'cancelled' then
    v_status := 'cancelled';
  elsif v.invoice_number is not null and btrim(v.invoice_number) <> '' then
    v_status := 'billed';
  else
    v_status := v.status;  -- unreachable in practice (a receipt needs an invoice); never invent a status
  end if;

  perform set_config('bhr.paperless_rpc', '1', true);
  update public.billing_events
     set receipt_number = null,
         status = v_status,
         paperless_receipt_status = null,
         paperless_receipt_started_at = null,
         paperless_receipt_document_id = null,
         paperless_receipt_pdf_path = null,
         paperless_receipt_error = null,
         paperless_receipt_date = null,
         paperless_receipt_payments = null,
         paperless_bill_closed_manually_at = null
   where id = p_event_id;

  return jsonb_build_object(
    'event_id', p_event_id,
    'client_id', v_client,
    'old_receipt_number', v.receipt_number,
    'old_pdf_path', v.paperless_receipt_pdf_path,
    'old_status', v.paperless_receipt_status
  );
end;
$$;
revoke all on function public.bhr_release_paperless_receipt(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.bhr_release_paperless_receipt(uuid, boolean) to authenticated;

-- ── 5. "סגרתי בפייפרלס" — Oren closed the חשבון עסקה in Paperless (the public API cannot link/close it; Phase 0) ──
create or replace function public.bhr_set_bill_closed_manually(p_event_id uuid, p_closed boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.billing_events%rowtype;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'bill_closed_forbidden' using errcode = '42501';
  end if;
  select * into v from public.billing_events where id = p_event_id for update;
  if not found then
    raise exception 'bill_closed_not_found' using errcode = 'P0002';
  end if;
  if coalesce(v.paperless_receipt_status, '') <> 'issued' then
    raise exception 'bill_closed_no_receipt' using errcode = 'P0001';
  end if;
  perform set_config('bhr.paperless_rpc', '1', true);
  update public.billing_events
     set paperless_bill_closed_manually_at = case when p_closed then coalesce(v.paperless_bill_closed_manually_at, now()) else null end
   where id = p_event_id;
  return jsonb_build_object('event_id', p_event_id, 'closed', p_closed);
end;
$$;
revoke all on function public.bhr_set_bill_closed_manually(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.bhr_set_bill_closed_manually(uuid, boolean) to authenticated;

-- ── 6. billing_event_emails: kind 'receipt' (the thank-you e-mail with the חשבונית מס/קבלה) ──
-- A receipt e-mail may carry an upsell (it counts in the 60-day rule together with kind='invoice'); a reminder never does.
alter table public.billing_event_emails drop constraint if exists billing_event_emails_kind_check;
alter table public.billing_event_emails add constraint billing_event_emails_kind_check check (kind in ('invoice', 'reminder', 'receipt'));
alter table public.billing_event_emails drop constraint if exists billing_event_emails_reminder_level_check;
alter table public.billing_event_emails add constraint billing_event_emails_reminder_level_check
  check ((kind = 'reminder' and coalesce(reminder_level, 0) in (1, 2)) or (kind in ('invoice', 'receipt') and reminder_level is null));
alter table public.billing_event_emails drop constraint if exists billing_event_emails_reminder_no_upsell_check;
alter table public.billing_event_emails add constraint billing_event_emails_reminder_no_upsell_check
  check (kind in ('invoice', 'receipt') or upsell_key is null);
