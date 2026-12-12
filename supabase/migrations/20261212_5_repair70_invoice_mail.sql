-- Repair 70 (Oren 12/12/2026): missing invoices — search Oren's mailbox, forward found invoices to the Paperless expense inbox
-- (one click), a ready draft to עידית (Outlook Drafts), one message to Oren with what was not found, a monthly automatic run.
-- Admin-only everywhere. Every table is written ONLY by the invoice-mail-search edge function (service role); clients read.

-- ── settings (singleton) ──
create table if not exists public.invoice_mail_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),
  paperless_inbox text not null default 'bk_lqwrbl0tjn@mail.paperless.tax'
    check (paperless_inbox ~* '^[a-z0-9._-]+@mail\.paperless\.tax$'),
  notify_email text not null default 'oren@banani-hr.com' check (notify_email = 'oren@banani-hr.com'),
  idit_email text check (idit_email is null or idit_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  idit_name text,
  idit_confirmed_at timestamptz,
  last_monthly_run_month text check (last_monthly_run_month is null or last_monthly_run_month ~ '^[0-9]{4}-[0-9]{2}$'),
  updated_at timestamptz not null default now()
);
insert into public.invoice_mail_settings (singleton) values (true) on conflict (singleton) do nothing;

-- ── runs: a manual search, or the monthly automatic run (a small state machine advanced by the cron tick) ──
create table if not exists public.invoice_mail_runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('search', 'monthly')),
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  trigger text not null check (trigger in ('manual', 'cron')),
  step text check (step is null or step in ('sync', 'search', 'notify', 'done')),
  status text not null default 'running' check (status in ('running', 'ok', 'partial', 'error', 'ms_expired')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  summary jsonb,
  error text,
  created_by uuid
);
create index if not exists invoice_mail_runs_month_idx on public.invoice_mail_runs (kind, started_at desc);

-- ── the best mailbox candidate per missing charge (references only — never the attachment bytes) ──
create table if not exists public.invoice_candidates (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid not null unique references public.finance_movements(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  run_id uuid references public.invoice_mail_runs(id) on delete set null,
  status text not null check (status in ('found', 'not_found')),
  score int not null default 0 check (score between 0 and 100),
  message_id text,
  sender text,
  sender_name text,
  subject text,
  received_at timestamptz,
  attachment_names text[] not null default '{}',
  web_link text,
  searched_at timestamptz not null default now(),
  constraint invoice_candidates_found check (status = 'not_found' or message_id is not null)
);
create index if not exists invoice_candidates_month_idx on public.invoice_candidates (month);

-- ── every forward to the Paperless inbox (one row per invoice, also a failed one) ──
create table if not exists public.invoice_forwards (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid not null references public.finance_movements(id) on delete cascade,
  message_id text not null,
  to_address text not null check (to_address ~* '^[a-z0-9._-]+@mail\.paperless\.tax$'),
  subject text,
  graph_status text not null,
  created_at timestamptz not null default now(),
  created_by uuid
);
create index if not exists invoice_forwards_mv_idx on public.invoice_forwards (movement_id);
create index if not exists invoice_forwards_at_idx on public.invoice_forwards (created_at desc);

-- ── outbox: the message to Oren (sent now, or queued to the next Sun–Thu 09:00–17:00) and the drafts to עידית ──
create table if not exists public.invoice_mail_outbox (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('missing_list', 'idit_draft')),
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  trigger text not null check (trigger in ('manual', 'cron')),
  to_address text not null,
  subject text not null,
  html text not null,
  status text not null check (status in ('queued', 'sending', 'sent', 'failed', 'drafted')),
  send_after timestamptz,
  graph_status text,
  web_link text,
  created_at timestamptz not null default now(),
  created_by uuid,
  sent_at timestamptz,
  constraint invoice_mail_outbox_to check (kind <> 'missing_list' or to_address = 'oren@banani-hr.com')
);
create index if not exists invoice_mail_outbox_due_idx on public.invoice_mail_outbox (status, send_after);

-- ── RLS: admin SELECT only; writes only by the service role ──
alter table public.invoice_mail_settings enable row level security;
alter table public.invoice_mail_runs enable row level security;
alter table public.invoice_candidates enable row level security;
alter table public.invoice_forwards enable row level security;
alter table public.invoice_mail_outbox enable row level security;
revoke all on public.invoice_mail_settings, public.invoice_mail_runs, public.invoice_candidates, public.invoice_forwards, public.invoice_mail_outbox from anon, authenticated;
grant select on public.invoice_mail_settings, public.invoice_mail_runs, public.invoice_candidates, public.invoice_forwards, public.invoice_mail_outbox to authenticated;
do $$ declare t text; begin
  foreach t in array array['invoice_mail_settings', 'invoice_mail_runs', 'invoice_candidates', 'invoice_forwards', 'invoice_mail_outbox'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.current_user_role() = ''admin'')', t || '_admin', t);
  end loop;
end $$;

-- ── the cron tick: every 10 minutes, Sun–Thu, 05:00–15:50 UTC (covers 09:00–17:00 Jerusalem in winter and summer).
-- The function itself decides (working hours, the monthly run time, the queue). The anon key + the shared secret live in
-- Vault (r70_anon_key, r70_cron_secret — written by scripts/r70/set-cron-secret.mjs, never in git).
create extension if not exists pg_net;
create extension if not exists pg_cron;
do $$ begin perform cron.unschedule('r70-invoice-mail-tick'); exception when others then null; end $$;
select cron.schedule('r70-invoice-mail-tick', '*/10 5-15 * * 0-4', $cron$
  select net.http_post(
    url := 'https://szunbwkmldepkwpxojma.supabase.co/functions/v1/invoice-mail-search',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'r70_anon_key'),
      'x-bhr-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'r70_cron_secret')),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 150000)
$cron$);
