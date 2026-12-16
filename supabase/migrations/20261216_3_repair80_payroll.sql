-- Repair 80 — payroll from עידית's payslips (Oren 16/12/2026: "עידית עושה את השכר").
-- pnl-sync { action: 'load_payslips' } reads Oren's mailbox (Graph, READ-ONLY): every PDF from idit@ / office@idit-cpa.com
-- received since 01/01/2026 that is not her P&L report → classified by its CONTENT (payslip / pension report / other) →
-- parsed (src/lib/payslip.ts) → numbers only. PRIVACY: never an ID number, bank details, address or the PDF itself.
-- • payroll_sources : one row per attachment looked at (so it is never downloaded again by the same parser version).
-- • payroll_months  : one row per payslip page = employee × work month; a newer payslip of the same employee + month with
--                     different numbers replaces the older one (is_current; history kept). Validation failures are kept
--                     with status 'mismatch' + the reason (never current).
-- • payroll_pension : the monthly "דוח לקופות גמל" — per fund × employee contributions (a cross-check).
-- • pnl_syncs.kind gains 'payroll' (one row per run).
-- RLS: admin SELECT only; written by the edge fn (service role). מנהלה / recruiter / anon: nothing.

create table if not exists public.payroll_sources (
  id uuid primary key default gen_random_uuid(),
  message_id text not null,
  attachment_name text not null,
  received_at timestamptz not null,
  subject text,
  kind text not null check (kind in ('payslip', 'pension', 'other', 'error')),
  status text not null check (status in ('ok', 'partial', 'error', 'skipped')),
  error text,
  pages int,
  parser_version int not null,
  created_at timestamptz not null default now(),
  unique (message_id, attachment_name, parser_version)
);
create index if not exists payroll_sources_received on public.payroll_sources (received_at desc);

create table if not exists public.payroll_months (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.payroll_sources(id) on delete cascade,
  page int not null,
  employee_key text not null,
  profile_id uuid references public.profiles(id) on delete set null,
  employee_name text not null check (length(employee_name) between 1 and 80),
  employee_no text check (employee_no ~ '^[0-9]{1,6}$'),
  work_month date not null check (extract(day from work_month) = 1),
  status text not null check (status in ('ok', 'mismatch')),
  error text,
  gross numeric(12,2) not null default 0,
  deductions numeric(12,2) not null default 0,
  net numeric(12,2) not null default 0,
  employer_bl numeric(12,2) not null default 0,
  employer_pension numeric(12,2) not null default 0,
  employer_severance numeric(12,2) not null default 0,
  employer_study_fund numeric(12,2) not null default 0,
  employer_other numeric(12,2) not null default 0,
  employer_other_labels text[] not null default '{}',
  final_payslip boolean not null default false,
  received_at timestamptz not null,
  is_current boolean not null default false,
  superseded_at timestamptz,
  created_at timestamptz not null default now(),
  check (not is_current or status = 'ok')
);
create unique index if not exists payroll_months_current on public.payroll_months (employee_key, work_month) where is_current;
create index if not exists payroll_months_month on public.payroll_months (work_month);

create table if not exists public.payroll_pension (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.payroll_sources(id) on delete cascade,
  employee_key text not null,
  profile_id uuid references public.profiles(id) on delete set null,
  employee_name text not null check (length(employee_name) between 1 and 80),
  employee_no text check (employee_no ~ '^[0-9]{1,6}$'),
  work_month date not null check (extract(day from work_month) = 1),
  fund text,
  salary numeric(12,2) not null default 0,
  employee_amt numeric(12,2) not null default 0,
  employer_amt numeric(12,2) not null default 0,
  severance_amt numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  received_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists payroll_pension_month on public.payroll_pension (work_month, employee_key);

alter table public.pnl_syncs drop constraint if exists pnl_syncs_kind_check;
alter table public.pnl_syncs add constraint pnl_syncs_kind_check check (kind in ('income', 'idit', 'payroll'));

alter table public.payroll_sources enable row level security;
alter table public.payroll_months enable row level security;
alter table public.payroll_pension enable row level security;
revoke all on public.payroll_sources, public.payroll_months, public.payroll_pension from anon;
revoke insert, update, delete, truncate on public.payroll_sources, public.payroll_months, public.payroll_pension from authenticated;

drop policy if exists r80_payroll_sources_admin_read on public.payroll_sources;
create policy r80_payroll_sources_admin_read on public.payroll_sources for select using (public.current_user_role() = 'admin');
drop policy if exists r80_payroll_months_admin_read on public.payroll_months;
create policy r80_payroll_months_admin_read on public.payroll_months for select using (public.current_user_role() = 'admin');
drop policy if exists r80_payroll_pension_admin_read on public.payroll_pension;
create policy r80_payroll_pension_admin_read on public.payroll_pension for select using (public.current_user_role() = 'admin');
