-- Repair 85 (Oren 21/12/2026) — התאמת הוצאות: "רק מה שחסר", the mailbox searched on its own, every Paperless rejection,
-- supplier portals. ADDITIVE: no column / table / status is removed or renamed. RLS: admin only (writes of the logs = the
-- invoice-mail-search edge function, service role). Applied through the Management API (scripts/r85/apply-migration.mjs).

-- ── D: "הורדתי והעברתי" (downloaded from the supplier's portal and sent to Paperless — waits for the match) ──
alter table public.expense_recon_decisions drop constraint if exists expense_recon_decisions_decision_check;
alter table public.expense_recon_decisions add constraint expense_recon_decisions_decision_check check (decision = any (array[
  'confirm_match', 'reject_match', 'private', 'no_invoice', 'invoice_requested', 'uploaded', 'paid_private', 'cash', 'duplicate',
  'proposal_rejected', 'portal_downloaded']));
alter table public.expense_recon_decisions drop constraint if exists expense_recon_decisions_target;
alter table public.expense_recon_decisions add constraint expense_recon_decisions_target check (
  case
    when decision = any (array['confirm_match', 'reject_match']) then movement_id is not null and paperless_expense_id is not null
    when decision = any (array['private', 'no_invoice', 'invoice_requested', 'uploaded', 'proposal_rejected', 'portal_downloaded']) then movement_id is not null and paperless_expense_id is null
    else movement_id is null and paperless_expense_id is not null
  end);

-- ── B: the per-supplier rule "העבר אוטומטית חשבוניות מ-<ספק>" (Oren switches it on; revocable; default off) ──
alter table public.recon_rule_approvals add column if not exists supplier_key text null check (supplier_key is null or length(supplier_key) between 1 and 200);
alter table public.recon_rule_approvals drop constraint if exists recon_rule_approvals_kind_check;
alter table public.recon_rule_approvals add constraint recon_rule_approvals_kind_check check (kind = any (array['owner_transfer', 'payroll', 'category_rule', 'auto_forward']));
alter table public.recon_rule_approvals drop constraint if exists recon_rule_approvals_supplier;
alter table public.recon_rule_approvals add constraint recon_rule_approvals_supplier check ((kind = 'auto_forward') = (supplier_key is not null));
drop index if exists public.recon_rule_approvals_active;
create unique index recon_rule_approvals_active on public.recon_rule_approvals
  (kind, coalesce(rule_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(supplier_key, '')) where revoked_at is null;
create or replace function public.bhr_recon_rule_approval_guard() returns trigger language plpgsql as $$
begin
  if old.revoked_at is not null then raise exception 'הכלל כבר בוטל' using errcode = '42501'; end if;
  if new.kind is distinct from old.kind or new.rule_id is distinct from old.rule_id or new.approved_at is distinct from old.approved_at
     or new.approved_by is distinct from old.approved_by or new.supplier_key is distinct from old.supplier_key or new.revoked_at is null then
    raise exception 'אפשר רק לבטל כלל' using errcode = '42501';
  end if;
  new.revoked_by := coalesce(auth.uid(), old.revoked_by);
  return new;
end $$;

-- ── B: why a message was found (evidence line) + who found it; forwards made by an approved rule ──
alter table public.invoice_candidates add column if not exists match_reasons text[] not null default '{}';
alter table public.invoice_candidates add column if not exists found_by text null check (found_by is null or found_by in ('manual', 'auto', 'scan'));
alter table public.invoice_forwards add column if not exists auto boolean not null default false;
alter table public.invoice_forwards add column if not exists digest_at timestamptz null;
alter table public.invoice_mail_settings add column if not exists last_auto_search_at timestamptz null;
alter table public.invoice_mail_settings add column if not exists last_mail_scan_at timestamptz null;
alter table public.invoice_mail_settings add column if not exists last_inbox_scan_at timestamptz null;
alter table public.invoice_mail_runs drop constraint if exists invoice_mail_runs_kind_check;
alter table public.invoice_mail_runs add constraint invoice_mail_runs_kind_check check (kind = any (array['search', 'monthly', 'auto']));

-- ── C: every answer of notifications@paperless.tax, whoever sent the original ──
create table if not exists public.paperless_inbox_events (
  id uuid primary key default gen_random_uuid(),
  notification_id text not null unique,
  received_at timestamptz not null,
  subject text null check (subject is null or length(subject) <= 300),
  result text not null check (result in ('ingested', 'no_document', 'duplicate', 'other')),
  files jsonb not null default '[]'::jsonb,
  original_sender text null check (original_sender is null or length(original_sender) <= 254),
  web_link text null,
  forward_id uuid null references public.invoice_forwards(id) on delete set null,
  movement_id uuid null references public.finance_movements(id) on delete set null,
  original_message_id text null,
  original_subject text null check (original_subject is null or length(original_subject) <= 500),
  original_received_at timestamptz null,
  original_web_link text null,
  fix_kind text null check (fix_kind is null or fix_kind in ('forward_file', 'open_link', 'ask_pdf', 'not_found')),
  fix_detail jsonb null,
  fix_status text null check (fix_status is null or fix_status in ('done', 'dismissed')),
  fix_result text null check (fix_result is null or length(fix_result) <= 200),
  fix_at timestamptz null,
  fix_by uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists paperless_inbox_events_received on public.paperless_inbox_events (received_at desc);
alter table public.paperless_inbox_events enable row level security;
revoke all on public.paperless_inbox_events from anon, authenticated;
grant select on public.paperless_inbox_events to authenticated;
drop policy if exists paperless_inbox_events_admin_read on public.paperless_inbox_events;
create policy paperless_inbox_events_admin_read on public.paperless_inbox_events for select to authenticated using (public.current_user_role() = 'admin');

-- ── A: "רק מה שחסר" / "הכל" — remembered per user ──
create table if not exists public.recon_user_prefs (
  profile_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  recon_view text not null default 'missing' check (recon_view in ('missing', 'all')),
  updated_at timestamptz not null default now()
);
alter table public.recon_user_prefs enable row level security;
revoke all on public.recon_user_prefs from anon, authenticated;
grant select, insert, update on public.recon_user_prefs to authenticated;
drop policy if exists recon_user_prefs_own on public.recon_user_prefs;
create policy recon_user_prefs_own on public.recon_user_prefs for all to authenticated
  using (profile_id = auth.uid() and public.current_user_role() = 'admin')
  with check (profile_id = auth.uid() and public.current_user_role() = 'admin');
