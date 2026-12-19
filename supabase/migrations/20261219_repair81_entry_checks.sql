-- Repair 81 (Oren 19/12/2026): "בדיקת הזנות" — quality checks on the expense documents Oren types into Paperless.
-- One row per (Paperless expense document, check) that is NOT ok. Written by the entry-checks edge function (service role);
-- Oren (admin) may only report "תוקן בפייפרלס" or dismiss ("לא בעיה") / undo a dismissal — column grants + a guard trigger.
-- Paperless itself is never written. Admin-only everywhere; מנהלה / recruiter / anon see nothing.

create table if not exists public.entry_checks (
  id uuid primary key default gen_random_uuid(),
  paperless_expense_id uuid not null references public.paperless_expenses(id) on delete cascade,
  check_code text not null check (check_code in ('amount_payment', 'no_payment', 'vat', 'doc_type', 'duplicate', 'account_supplier', 'account_category', 'date', 'private')),
  severity text not null check (severity in ('warning', 'error')),
  message text not null check (length(message) between 1 and 800),
  fix text check (fix is null or length(fix) <= 400),
  evidence jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'dismissed', 'fixed')),
  dismissed_reason text check (dismissed_reason is null or length(dismissed_reason) <= 300),
  dismissed_by uuid,
  dismissed_at timestamptz,
  fix_reported_at timestamptz,
  fix_reported_by uuid,
  recheck_failed_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  closed_at timestamptz,
  notified_at timestamptz,
  unique (paperless_expense_id, check_code),
  constraint entry_checks_dismiss check (status <> 'dismissed' or length(coalesce(trim(dismissed_reason), '')) > 0)
);
create index if not exists entry_checks_status_idx on public.entry_checks (status, severity);

create table if not exists public.entry_check_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  trigger text not null check (trigger in ('manual', 'sync', 'cron')),
  status text not null default 'running' check (status in ('running', 'ok', 'error')),
  docs int,
  findings int,
  inserted int,
  closed int,
  new_count int,
  open_errors int,
  open_warnings int,
  duration_ms int,
  error text,
  created_by uuid
);
create index if not exists entry_check_runs_started_idx on public.entry_check_runs (started_at desc);

-- singleton: the weekly digest bookkeeping (written by the edge fn)
create table if not exists public.entry_check_settings (
  id int primary key default 1 check (id = 1),
  last_digest_week text,
  last_digest_at timestamptz,
  last_digest_count int,
  last_digest_error text
);
insert into public.entry_check_settings (id) values (1) on conflict (id) do nothing;

alter table public.entry_checks enable row level security;
alter table public.entry_check_runs enable row level security;
alter table public.entry_check_settings enable row level security;
revoke all on public.entry_checks, public.entry_check_runs, public.entry_check_settings from anon, authenticated;
grant select on public.entry_checks, public.entry_check_runs, public.entry_check_settings to authenticated;
-- the only columns a browser may change (Oren's two actions); everything else = the edge function (service role)
grant update (status, dismissed_reason, fix_reported_at) on public.entry_checks to authenticated;

drop policy if exists entry_checks_admin_read on public.entry_checks;
create policy entry_checks_admin_read on public.entry_checks for select to authenticated using (public.current_user_role() = 'admin');
drop policy if exists entry_checks_admin_update on public.entry_checks;
create policy entry_checks_admin_update on public.entry_checks for update to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists entry_check_runs_admin_read on public.entry_check_runs;
create policy entry_check_runs_admin_read on public.entry_check_runs for select to authenticated using (public.current_user_role() = 'admin');
drop policy if exists entry_check_settings_admin_read on public.entry_check_settings;
create policy entry_check_settings_admin_read on public.entry_check_settings for select to authenticated using (public.current_user_role() = 'admin');

-- guard: a browser (auth.uid() set) may only open → dismissed (reason required), dismissed → open (undo), and report a fix
-- on an open finding; who / when are stamped here, never taken from the client. The service role (edge fn) is not limited.
create or replace function public.bhr_entry_checks_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if auth.uid() is null then return new; end if; -- service role / SQL
  if new.status is distinct from old.status then
    if old.status = 'open' and new.status = 'dismissed' then
      if length(coalesce(trim(new.dismissed_reason), '')) = 0 then
        raise exception 'entry_check_reason_required' using errcode = 'P0001', hint = 'נא לכתוב סיבה קצרה';
      end if;
      new.dismissed_by := auth.uid(); new.dismissed_at := now(); new.dismissed_reason := trim(new.dismissed_reason);
    elsif old.status = 'dismissed' and new.status = 'open' then
      new.dismissed_by := null; new.dismissed_at := null; new.dismissed_reason := null;
    else
      raise exception 'entry_check_bad_status' using errcode = 'P0001', hint = 'שינוי סטטוס לא מותר';
    end if;
  elsif new.dismissed_reason is distinct from old.dismissed_reason then
    raise exception 'entry_check_bad_status' using errcode = 'P0001', hint = 'שינוי סטטוס לא מותר';
  end if;
  if new.fix_reported_at is distinct from old.fix_reported_at then
    if new.fix_reported_at is null then
      new.fix_reported_by := null; -- undo "תוקן בפייפרלס"
    elsif old.status <> 'open' or new.status <> 'open' then
      raise exception 'entry_check_bad_status' using errcode = 'P0001', hint = 'אפשר לסמן "תוקן" רק בממצא פתוח';
    else
      new.fix_reported_at := now(); new.fix_reported_by := auth.uid(); new.recheck_failed_at := null;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.bhr_entry_checks_guard() from public, anon, authenticated;
drop trigger if exists trg_entry_checks_guard on public.entry_checks;
create trigger trg_entry_checks_guard before update on public.entry_checks for each row execute function public.bhr_entry_checks_guard();

-- the tick: run the checks after a new Paperless sync (or once a day) + the Sunday 09:30 digest (the function decides the
-- time itself — DST-safe). Sun–Thu every 10 minutes 05:00–15:50 UTC. Same Vault secrets as Repair 70 (never in git).
do $$ begin perform cron.unschedule('r81-entry-checks-tick'); exception when others then null; end $$;
select cron.schedule('r81-entry-checks-tick', '*/10 5-15 * * 0-4', $cron$
  select net.http_post(
    url := 'https://szunbwkmldepkwpxojma.supabase.co/functions/v1/entry-checks',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'r70_anon_key'),
      'x-bhr-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'r70_cron_secret')),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 120000)
$cron$);
