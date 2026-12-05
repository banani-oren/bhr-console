-- Repair 46 — Paperless: release an issue ("בטל הפקה") + send the issued חשבון עסקה from Oren's Outlook.
-- Applied via the Management API with a UTF-8 Node script (never through a shell variable — Hebrew).

-- ── 1. Oren's Outlook connection (Microsoft Graph, delegated) ─────────────────────────────
-- The refresh token is stored AES-GCM-encrypted (key = edge secret TOKEN_ENC_KEY). NO client access at all:
-- RLS on, no policy, every table privilege revoked from anon/authenticated. Only the service role (edge functions) reads/writes.
create table if not exists public.ms_mail_connections (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  ms_upn text,
  refresh_token_enc text,
  connected_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_error text
);
alter table public.ms_mail_connections enable row level security;
revoke all on table public.ms_mail_connections from anon, authenticated;

-- Status only — never a token. Admin only.
create or replace function public.get_my_mail_connection()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'mail_connection_forbidden' using errcode = '42501';
  end if;
  return coalesce(
    (select jsonb_build_object('connected', true, 'ms_upn', c.ms_upn, 'connected_at', c.connected_at, 'last_error', c.last_error)
       from public.ms_mail_connections c where c.profile_id = auth.uid()),
    jsonb_build_object('connected', false, 'ms_upn', null, 'connected_at', null, 'last_error', null)
  );
end;
$$;
revoke all on function public.get_my_mail_connection() from public, anon, authenticated, service_role;
grant execute on function public.get_my_mail_connection() to authenticated;

-- ── 2. Log of the e-mails sent to clients ─────────────────────────────────────────────────
-- Inserts only by the service role (send-billing-email). Admin SELECT only. A log row is written for a failed send too.
create table if not exists public.billing_event_emails (
  id uuid primary key default gen_random_uuid(),
  billing_event_id uuid references public.billing_events(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  to_emails text[] not null,
  subject text not null,
  body text not null,
  upsell_key text null check (upsell_key is null or upsell_key in ('jobs', 'training')),
  graph_status text not null,            -- 'sent' | 'failed:<reason>'
  sent_at timestamptz not null default now(),
  sent_by uuid references public.profiles(id) on delete set null
);
create index if not exists billing_event_emails_event_idx on public.billing_event_emails (billing_event_id, sent_at desc);
create index if not exists billing_event_emails_client_idx on public.billing_event_emails (client_id, sent_at desc);
alter table public.billing_event_emails enable row level security;
revoke all on table public.billing_event_emails from anon, authenticated;
grant select on table public.billing_event_emails to authenticated;
drop policy if exists admin_billing_event_emails_read on public.billing_event_emails;
create policy admin_billing_event_emails_read on public.billing_event_emails for select
  using (public.current_user_role() = 'admin');

-- ── 3. "בטל הפקה" ─────────────────────────────────────────────────────────────────────────
-- Clears invoice_number / invoice_date EXACTLY as clearing the number by hand does (buildBillingEventPatch):
-- invoice_number, invoice_date, invoice_sent, invoice_send_date → null/false, invoice_send_date_is_manual → false,
-- status recomputed from a neutral baseline (cancelled stays; else approved ∧ billing_date ≤ today → to_bill, else pending);
-- due_date / send-date follow by their own triggers. Plus every paperless_* column → null.
-- Returns what the edge function needs to MOVE (never delete) the stored PDF.
create or replace function public.bhr_release_paperless_issue(p_event_id uuid, p_confirmed boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.billing_events%rowtype;
  v_client uuid;
  v_approved boolean;
  v_status text;
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'release_forbidden' using errcode = '42501';
  end if;
  if p_confirmed is distinct from true then
    raise exception 'release_not_confirmed' using errcode = 'P0001';
  end if;
  select * into v from public.billing_events where id = p_event_id for update;
  if not found then
    raise exception 'release_not_found' using errcode = 'P0002';
  end if;
  if v.status = 'paid' or nullif(btrim(coalesce(v.receipt_number, '')), '') is not null or v.payment_date is not null then
    raise exception 'לא ניתן לבטל הפקה של חיוב ששולם' using errcode = 'P0001';
  end if;
  if coalesce(v.paperless_issue_status, '') not in ('issued', 'unknown', 'failed')
     and not (coalesce(v.paperless_issue_status, '') = 'issuing'
              and coalesce(v.paperless_issue_started_at, now()) < now() - interval '5 minutes') then
    raise exception 'release_nothing_to_release' using errcode = 'P0001';
  end if;

  select t.client_id, (not coalesce(t.needs_approval, false)) or t.approved_at is not null
    into v_client, v_approved
    from public.transactions t where t.id = v.transaction_id;

  if v.status = 'cancelled' then
    v_status := 'cancelled';
  elsif coalesce(v_approved, false) and v.billing_date is not null and v.billing_date <= v_today then
    v_status := 'to_bill';
  else
    v_status := 'pending';
  end if;

  perform set_config('bhr.paperless_rpc', '1', true);
  update public.billing_events
     set invoice_number = null,
         invoice_date = null,
         invoice_sent = false,
         invoice_send_date = null,
         invoice_send_date_is_manual = false,
         status = v_status,
         paperless_issue_status = null,
         paperless_issue_started_at = null,
         paperless_document_id = null,
         paperless_pdf_path = null,
         paperless_issue_error = null
   where id = p_event_id;

  return jsonb_build_object(
    'event_id', p_event_id,
    'client_id', v_client,
    'old_invoice_number', v.invoice_number,
    'old_pdf_path', v.paperless_pdf_path,
    'old_issue_status', v.paperless_issue_status
  );
end;
$$;
revoke all on function public.bhr_release_paperless_issue(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.bhr_release_paperless_issue(uuid, boolean) to authenticated;
