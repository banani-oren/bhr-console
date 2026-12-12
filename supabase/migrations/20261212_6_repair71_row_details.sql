-- Repair 71 — "התאמת הוצאות": every detail we have per row + "למי?" evidence (Oren 12/12/2026).
-- Additive only. Nothing removed or renamed.

-- ── A. row details on the imported movements (filled by the parser; NOT part of dedupe_key) ──
alter table public.finance_movements
  add column if not exists value_date date,
  add column if not exists reference text check (reference is null or length(reference) <= 40),
  add column if not exists balance_after numeric(14,2),
  add column if not exists txn_type text check (txn_type is null or length(txn_type) <= 60),
  add column if not exists provider_note text check (provider_note is null or length(provider_note) <= 300),
  add column if not exists fx_rate text check (fx_rate is null or length(fx_rate) <= 20),
  add column if not exists pay_method text check (pay_method is null or length(pay_method) <= 60);

-- ── B1. the owner's PRIVATE account: last digits only (like business_account_suffix; never the number, never in code) ──
alter table public.finance_sync_settings
  add column if not exists private_account_suffix text check (private_account_suffix is null or private_account_suffix ~ '^[0-9]{3,6}$');

-- Fingerprints of the private account's CREDITS — date, amount, אסמכתא. No description, no balance, no debits,
-- no account number. Used ONLY to label business transfers as "→ לחשבון הפרטי שלך (משיכת בעלים)".
-- Never part of the cash position, never listed in the UI. Written only by the service role (import / finance-sync).
create table if not exists public.private_credit_fingerprints (
  id uuid primary key default gen_random_uuid(),
  txn_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  reference text check (reference is null or length(reference) <= 40),
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists private_credit_fingerprints_date_idx on public.private_credit_fingerprints (txn_date);

-- ── B7. Oren's own "מי זה?" label per movement ──
create table if not exists public.movement_labels (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid not null unique references public.finance_movements(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 120),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create or replace function public.bhr_movement_label_stamp() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists trg_movement_label_stamp on public.movement_labels;
create trigger trg_movement_label_stamp before update on public.movement_labels
  for each row execute function public.bhr_movement_label_stamp();

-- ── RLS: admin only ──
alter table public.private_credit_fingerprints enable row level security;
alter table public.movement_labels enable row level security;
revoke all on public.private_credit_fingerprints, public.movement_labels from anon, authenticated;
grant select on public.private_credit_fingerprints to authenticated;
grant select, insert, update, delete on public.movement_labels to authenticated;

drop policy if exists private_credit_fingerprints_admin on public.private_credit_fingerprints;
create policy private_credit_fingerprints_admin on public.private_credit_fingerprints for select to authenticated
  using (public.current_user_role() = 'admin');
drop policy if exists movement_labels_admin on public.movement_labels;
create policy movement_labels_admin on public.movement_labels for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
