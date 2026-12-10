-- Repair 64 (Oren 2026-12-10): THE one decision of the cash-flow plan, persisted server-side so /cashflow, the
-- dashboard and /m/dashboard always agree: "בכמה חודשים לסגור את המינוס?" (1–24, default 6).
-- cashflow_settings keeps its admin-only RLS (cashflow_settings_admin_all) and its audit trigger
-- (bhr_audit_cashflow_settings → audit_log row "הגדרות תזרים" on every change) — nothing new to grant.
alter table public.cashflow_settings
  add column if not exists recover_months int not null default 6,
  add column if not exists recover_months_set_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cashflow_settings_recover_months_check') then
    alter table public.cashflow_settings
      add constraint cashflow_settings_recover_months_check check (recover_months between 1 and 24);
  end if;
end $$;

-- recover_months_set_at is stamped by the server whenever the decision changes (the client never sends it).
create or replace function public.bhr_cashflow_recover_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.recover_months is distinct from old.recover_months then
    new.recover_months_set_at := now();
  else
    new.recover_months_set_at := old.recover_months_set_at;
  end if;
  return new;
end $$;
revoke all on function public.bhr_cashflow_recover_stamp() from public, anon, authenticated;

drop trigger if exists trg_cashflow_settings_recover_stamp on public.cashflow_settings;
create trigger trg_cashflow_settings_recover_stamp
  before insert or update on public.cashflow_settings
  for each row execute function public.bhr_cashflow_recover_stamp();
