-- Repair 58 — מספר הקצאה (Israel Invoices allocation number) of the Paperless documents.
-- Paperless returns it as sTaxConfirm (create response / documents.search) for every Bill and InvoiceReceipt whose amount
-- before VAT is above the threshold (₪5,000 since 2026-06-01). Verified read-only 2026-12-08 (Part A of Repair 58).
-- Applied via the Management API with a UTF-8 Node script.

-- ── 1. Columns ─────────────────────────────────────────────────────────────
alter table public.billing_events
  add column if not exists paperless_tax_confirm text null,          -- מספר הקצאה of the חשבון עסקה (invoice_number)
  add column if not exists paperless_receipt_tax_confirm text null;  -- מספר הקצאה of the חשבונית מס/קבלה (receipt_number)

-- ── 2. Guard trigger: the two columns join the server-only set (Repair 45/56 rules kept verbatim) ──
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
        or new.paperless_receipt_payments is not null or new.paperless_bill_closed_manually_at is not null
        or new.paperless_tax_confirm is not null or new.paperless_receipt_tax_confirm is not null) and not v_ok then
      raise exception 'paperless_columns_server_only' using errcode = '42501';
    end if;
    return new;
  end if;

  -- UPDATE
  if (new.paperless_issue_status, new.paperless_issue_started_at, new.paperless_document_id,
      new.paperless_pdf_path, new.paperless_issue_error,
      new.paperless_receipt_status, new.paperless_receipt_started_at, new.paperless_receipt_document_id,
      new.paperless_receipt_pdf_path, new.paperless_receipt_error, new.paperless_receipt_date,
      new.paperless_receipt_payments, new.paperless_bill_closed_manually_at,
      new.paperless_tax_confirm, new.paperless_receipt_tax_confirm)
     is distinct from
     (old.paperless_issue_status, old.paperless_issue_started_at, old.paperless_document_id,
      old.paperless_pdf_path, old.paperless_issue_error,
      old.paperless_receipt_status, old.paperless_receipt_started_at, old.paperless_receipt_document_id,
      old.paperless_receipt_pdf_path, old.paperless_receipt_error, old.paperless_receipt_date,
      old.paperless_receipt_payments, old.paperless_bill_closed_manually_at,
      old.paperless_tax_confirm, old.paperless_receipt_tax_confirm)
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

-- ── 3. An allocation number belongs to ONE document number: when the number changes (hand edit, "בטל הפקה" of a bill
--       or a receipt) and the same statement did not set a new allocation value, the old one is cleared.
--       Named so it fires AFTER trg_billing_events_guard_paperless (BEFORE triggers run in name order: 'g' < 't'),
--       so the guard never sees this server-side clearing as a client write.
create or replace function public.bhr_clear_stale_tax_confirm()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.invoice_number is distinct from old.invoice_number
     and new.paperless_tax_confirm is not distinct from old.paperless_tax_confirm then
    new.paperless_tax_confirm := null;
  end if;
  if new.receipt_number is distinct from old.receipt_number
     and new.paperless_receipt_tax_confirm is not distinct from old.paperless_receipt_tax_confirm then
    new.paperless_receipt_tax_confirm := null;
  end if;
  return new;
end;
$$;
revoke all on function public.bhr_clear_stale_tax_confirm() from public, anon, authenticated;

drop trigger if exists trg_billing_events_tax_confirm_clear on public.billing_events;
create trigger trg_billing_events_tax_confirm_clear
  before update on public.billing_events
  for each row execute function public.bhr_clear_stale_tax_confirm();
