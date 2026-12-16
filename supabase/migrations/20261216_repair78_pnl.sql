-- Repair 78 — monthly P&L (דוח רווח והפסד) side by side with עידית's.
-- • idit_pnl_reports / idit_pnl_lines: עידית's "דוח רווח והפסד לפי חודשים - BANANI HR" PDFs read from Oren's mailbox
--   (pnl-sync edge fn, Graph read-only) + parsed. History kept; the newest 'ok' report per tax year is the one compared.
-- • paperless_income_docs: Paperless income documents (InvoiceReceipt / Invoice / Refund; Bill + Receipt stored with their
--   type but never counted) — read-only documents.search by the pnl-sync edge fn.
-- • pnl_account_map: account → section (seeded from עידית's report; editable by the admin).
-- • pnl_syncs: one row per run (income / idit).
-- RLS: admin only (current_user_role()); reports / lines / income docs / syncs are SELECT-only for clients (written by the
-- edge fn = service role); the map is admin ALL. מנהלה / recruiter / anon: nothing.

create table if not exists public.idit_pnl_reports (
  id uuid primary key default gen_random_uuid(),
  tax_year int not null check (tax_year between 2020 and 2100),
  as_of date,
  received_at timestamptz not null,
  message_id text not null,
  attachment_name text not null,
  subject text,
  from_address text,
  pdf_path text,
  status text not null check (status in ('ok', 'mismatch', 'parse_error')),
  error text,
  checks jsonb not null default '[]'::jsonb,
  parser_version int not null default 1,
  created_at timestamptz not null default now(),
  unique (message_id, attachment_name, parser_version)
);
create index if not exists idit_pnl_reports_year on public.idit_pnl_reports (tax_year, received_at desc);

create table if not exists public.idit_pnl_lines (
  id bigserial primary key,
  report_id uuid not null references public.idit_pnl_reports(id) on delete cascade,
  line_no int not null,
  section text not null,
  account text not null,
  kind text not null check (kind in ('line', 'section_total', 'net')),
  -- months 1..12, before VAT, signed as printed (expenses negative in the totals rows only when printed so)
  amounts numeric(14,2)[] not null check (array_length(amounts, 1) = 12),
  total numeric(14,2) not null
);
create index if not exists idit_pnl_lines_report on public.idit_pnl_lines (report_id, line_no);

create table if not exists public.paperless_income_docs (
  id uuid primary key default gen_random_uuid(),
  paperless_doc_id text not null unique,
  doc_type text not null,
  doc_number text,
  doc_date date not null,
  client_id text,
  client_name text,
  amount_ex_vat numeric(14,2) not null,
  vat numeric(14,2),
  closed boolean,
  items jsonb,
  synced_at timestamptz not null default now(),
  removed_at timestamptz
);
create index if not exists paperless_income_docs_date on public.paperless_income_docs (doc_date);

create table if not exists public.pnl_account_map (
  account text primary key,
  section text not null check (length(section) between 1 and 80),
  source text not null default 'manual' check (source in ('idit', 'manual', 'seed')),
  updated_at timestamptz not null default now()
);

create table if not exists public.pnl_syncs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('income', 'idit')),
  trigger text not null default 'manual' check (trigger in ('manual', 'cron')),
  status text not null default 'running' check (status in ('running', 'ok', 'error')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_by uuid,
  detail jsonb,
  error text
);
create index if not exists pnl_syncs_kind on public.pnl_syncs (kind, started_at desc);

alter table public.idit_pnl_reports enable row level security;
alter table public.idit_pnl_lines enable row level security;
alter table public.paperless_income_docs enable row level security;
alter table public.pnl_account_map enable row level security;
alter table public.pnl_syncs enable row level security;
revoke all on public.idit_pnl_reports, public.idit_pnl_lines, public.paperless_income_docs, public.pnl_account_map, public.pnl_syncs from anon;
revoke insert, update, delete on public.idit_pnl_reports, public.idit_pnl_lines, public.paperless_income_docs, public.pnl_syncs from authenticated;
revoke usage on sequence public.idit_pnl_lines_id_seq from anon, authenticated;

drop policy if exists r78_idit_reports_admin_read on public.idit_pnl_reports;
create policy r78_idit_reports_admin_read on public.idit_pnl_reports for select using (public.current_user_role() = 'admin');
drop policy if exists r78_idit_lines_admin_read on public.idit_pnl_lines;
create policy r78_idit_lines_admin_read on public.idit_pnl_lines for select using (public.current_user_role() = 'admin');
drop policy if exists r78_income_admin_read on public.paperless_income_docs;
create policy r78_income_admin_read on public.paperless_income_docs for select using (public.current_user_role() = 'admin');
drop policy if exists r78_syncs_admin_read on public.pnl_syncs;
create policy r78_syncs_admin_read on public.pnl_syncs for select using (public.current_user_role() = 'admin');
drop policy if exists r78_map_admin_all on public.pnl_account_map;
create policy r78_map_admin_all on public.pnl_account_map for all
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- Seed: עידית's account names → her sections (report of 14/12/2026). The edge fn adds any new account of a parsed report.
insert into public.pnl_account_map (account, section, source) values
  ('הכנסות ממתן שירותים', 'הכנסות', 'seed'),
  ('קניות סחורה', 'עלות המכירות והשירותים', 'seed'),
  ('שכר עבודה', 'שכר עבודה', 'seed'),
  ('נלוות לשכר עבודה', 'שכר עבודה', 'seed'),
  ('ביטוח לאומי מעביד', 'שכר עבודה', 'seed'),
  ('עבודות חוץ / קבלני משנה', 'שכר עבודה', 'seed'),
  ('שכירות', 'הוצאות הנהלה וכלליות', 'seed'),
  ('שכירות - נכסים', 'הוצאות הנהלה וכלליות', 'seed'),
  ('אחזקת קטנוע', 'הוצאות הנהלה וכלליות', 'seed'),
  ('קטנוע - דלק', 'הוצאות הנהלה וכלליות', 'seed'),
  ('חשמל ומים גז', 'הוצאות הנהלה וכלליות', 'seed'),
  ('מיסי עיריה', 'הוצאות הנהלה וכלליות', 'seed'),
  ('משרדיות', 'הוצאות הנהלה וכלליות', 'seed'),
  ('פרסום', 'הוצאות הנהלה וכלליות', 'seed'),
  ('משפטיות ושכר מקצועי', 'הוצאות הנהלה וכלליות', 'seed'),
  ('הנח"ש וייעוץ', 'הוצאות הנהלה וכלליות', 'seed'),
  ('טלפון נייד', 'הוצאות הנהלה וכלליות', 'seed'),
  ('שירותי אינטרנט', 'הוצאות הנהלה וכלליות', 'seed'),
  ('כיבודים', 'הוצאות הנהלה וכלליות', 'seed'),
  ('שי לחג', 'הוצאות הנהלה וכלליות', 'seed'),
  ('אחזקה העסק ותיקונים', 'הוצאות הנהלה וכלליות', 'seed'),
  ('נסיעות והובלות', 'הוצאות הנהלה וכלליות', 'seed'),
  ('השתלמות וספרות מיקצועית', 'הוצאות הנהלה וכלליות', 'seed'),
  ('אחזקת רכב', 'הוצאות אחזקת רכב', 'seed'),
  ('דלק כלי רכב', 'הוצאות אחזקת רכב', 'seed'),
  ('ביטוח ורישוי כלי רכב', 'הוצאות אחזקת רכב', 'seed')
on conflict (account) do nothing;

-- Private bucket for עידית's PDFs: admin read, writes by the service role only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('idit-reports', 'idit-reports', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;
drop policy if exists r78_idit_reports_read_admin on storage.objects;
create policy r78_idit_reports_read_admin on storage.objects for select
  using (bucket_id = 'idit-reports' and public.current_user_role() = 'admin');
