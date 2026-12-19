-- Repair 82 (Oren 19/12/2026) — (A) the console never decides alone · (B) "בקש חשבונית מהספק" = a real draft in Oren's Outlook.
-- Additive. RLS admin only (current_user_role()); anon nothing.

-- ── A: "לא" on a proposal ("הצעה: פרטי?") is Oren's decision too (append-only like every other decision) ──
alter table public.expense_recon_decisions drop constraint if exists expense_recon_decisions_decision_check;
alter table public.expense_recon_decisions add constraint expense_recon_decisions_decision_check check (decision in (
  'confirm_match', 'reject_match', 'private', 'no_invoice', 'invoice_requested', 'uploaded', 'paid_private', 'cash', 'duplicate', 'proposal_rejected'));
alter table public.expense_recon_decisions drop constraint if exists expense_recon_decisions_target;
alter table public.expense_recon_decisions add constraint expense_recon_decisions_target check (
  case
    when decision in ('confirm_match', 'reject_match') then movement_id is not null and paperless_expense_id is not null
    when decision in ('private', 'no_invoice', 'invoice_requested', 'uploaded', 'proposal_rejected') then movement_id is not null and paperless_expense_id is null
    else movement_id is null and paperless_expense_id is not null
  end);

-- ── A: the rules Oren approved explicitly — ONLY these may set a judgement status automatically ──
create table if not exists public.recon_rule_approvals (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('owner_transfer', 'payroll', 'category_rule')),
  rule_id uuid null references public.finance_category_rules(id) on delete cascade,
  label text not null check (length(label) <= 300),
  approved_at timestamptz not null default now(),
  approved_by uuid null default auth.uid() references public.profiles(id) on delete set null,
  revoked_at timestamptz null,
  revoked_by uuid null references public.profiles(id) on delete set null,
  constraint recon_rule_approvals_rule check ((kind = 'category_rule') = (rule_id is not null))
);
create unique index if not exists recon_rule_approvals_active on public.recon_rule_approvals (kind, coalesce(rule_id, '00000000-0000-0000-0000-000000000000'::uuid)) where revoked_at is null;
alter table public.recon_rule_approvals enable row level security;
revoke all on public.recon_rule_approvals from anon, authenticated;
grant select, insert, update on public.recon_rule_approvals to authenticated;
drop policy if exists recon_rule_approvals_admin on public.recon_rule_approvals;
create policy recon_rule_approvals_admin on public.recon_rule_approvals for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
-- an approval only changes by being revoked once (who / when stamped here)
create or replace function public.bhr_recon_rule_approval_guard() returns trigger language plpgsql as $$
begin
  if old.revoked_at is not null then raise exception 'הכלל כבר בוטל' using errcode = '42501'; end if;
  if new.kind is distinct from old.kind or new.rule_id is distinct from old.rule_id or new.approved_at is distinct from old.approved_at
     or new.approved_by is distinct from old.approved_by or new.revoked_at is null then
    raise exception 'אפשר רק לבטל כלל' using errcode = '42501';
  end if;
  new.revoked_by := coalesce(auth.uid(), old.revoked_by);
  return new;
end $$;
drop trigger if exists trg_recon_rule_approval_guard on public.recon_rule_approvals;
create trigger trg_recon_rule_approval_guard before update on public.recon_rule_approvals for each row execute function public.bhr_recon_rule_approval_guard();
-- the two rules Oren approved on 12/12/2026 (Repair 71 B1 "כן" + B6)
insert into public.recon_rule_approvals (kind, rule_id, label, approved_at, approved_by)
select 'owner_transfer', null, 'העברה לחשבון הפרטי (משיכת בעלים) → לא דורש חשבונית', '2026-12-12T12:00:00+02', null
where not exists (select 1 from public.recon_rule_approvals where kind = 'owner_transfer' and revoked_at is null);
insert into public.recon_rule_approvals (kind, rule_id, label, approved_at, approved_by)
select 'payroll', null, 'תשלום משכורות מהבנק → לא דורש חשבונית', '2026-12-12T12:00:00+02', null
where not exists (select 1 from public.recon_rule_approvals where kind = 'payroll' and revoked_at is null);

-- ── B1: how to reach a supplier for a missing document ──
create table if not exists public.supplier_contacts (
  id uuid primary key default gen_random_uuid(),
  supplier_key text not null unique check (length(supplier_key) between 1 and 200),
  supplier_name text null check (supplier_name is null or length(supplier_name) <= 200),
  channel text not null check (channel in ('email', 'portal', 'none')),
  address text null check (address is null or (length(address) <= 254 and address ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  url text null check (url is null or (length(url) <= 500 and url ~* '^https://')),
  steps text[] null,
  source text not null check (source in ('mailbox', 'reply_to', 'domain', 'paperless', 'web', 'portal_list', 'manual')),
  source_detail text null check (source_detail is null or length(source_detail) <= 500),
  source_date date null,
  confidence int not null default 0 check (confidence between 0 and 100),
  foreign_supplier boolean not null default false,
  last_verified timestamptz not null default now(),
  updated_by uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint supplier_contacts_shape check ((channel = 'email' and address is not null) or (channel = 'portal' and url is not null) or channel = 'none')
);
alter table public.supplier_contacts enable row level security;
revoke all on public.supplier_contacts from anon, authenticated;
grant select, insert, update on public.supplier_contacts to authenticated;
drop policy if exists supplier_contacts_admin on public.supplier_contacts;
create policy supplier_contacts_admin on public.supplier_contacts for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- ── B2: every draft the console created (in Oren's Outlook Drafts — never sent by the console) ──
create table if not exists public.invoice_requests (
  id uuid primary key default gen_random_uuid(),
  supplier_key text not null,
  supplier_name text null,
  movement_ids uuid[] not null,
  to_address text not null,
  subject text not null,
  lang text not null check (lang in ('he', 'en')),
  status text not null check (status in ('drafted', 'failed')),
  graph_status text null,
  graph_message_id text null,
  web_link text null,
  created_by uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists invoice_requests_movements on public.invoice_requests using gin (movement_ids);
alter table public.invoice_requests enable row level security;
revoke all on public.invoice_requests from anon, authenticated;
grant select on public.invoice_requests to authenticated;
drop policy if exists invoice_requests_admin_read on public.invoice_requests;
create policy invoice_requests_admin_read on public.invoice_requests for select to authenticated using (public.current_user_role() = 'admin');

-- ── B2: who we are (the business number lives in the DB, never in git) ──
alter table public.invoice_mail_settings add column if not exists business_name text null;
alter table public.invoice_mail_settings add column if not exists business_tax_id text null check (business_tax_id is null or business_tax_id ~ '^[0-9]{8,9}$');
