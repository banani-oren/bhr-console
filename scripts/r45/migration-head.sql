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
