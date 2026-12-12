-- Repair 69 (Oren 12/12/2026): monthly expense reconciliation — bank + business cards ↔ Paperless expense documents.
-- The console only READS Paperless (documents.search, iDocType 1 = Expense). Admin-only everywhere.

-- ── Paperless expense documents (written only by the paperless-expenses edge fn / scripts with the service role) ──
create table if not exists public.paperless_expenses (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('api', 'kartesset')),
  paperless_doc_id text unique,
  period text not null check (period ~ '^[0-9]{4}-[0-9]{2}$'),
  doc_date date not null,
  supplier text not null,
  supplier_ref text,
  tax_id text,
  doc_number text,
  account_code text,
  account_name text,
  amount_total numeric(14,2) not null,
  vat numeric(14,2) not null default 0,
  amount_ex_vat numeric(14,2) not null,
  currency text,
  amount_currency numeric(14,2),
  file_ref text,
  dedupe_key text not null unique,
  removed_at timestamptz,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists paperless_expenses_date_idx on public.paperless_expenses (doc_date);

create table if not exists public.paperless_expense_syncs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'ok', 'error')),
  window_from date,
  window_to date,
  fetched int,
  inserted int,
  updated int,
  removed int,
  error text,
  created_by uuid
);

-- ── learned aliases: card/bank merchant ↔ Paperless supplier (written when Oren confirms a match) ──
create table if not exists public.supplier_aliases (
  id uuid primary key default gen_random_uuid(),
  merchant_norm text not null check (length(merchant_norm) between 1 and 200),
  supplier_key text not null check (length(supplier_key) between 1 and 200),
  supplier_name text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (merchant_norm, supplier_key)
);

-- ── every decision Oren takes (append-only log; "undo" = revoked_at) ──
create table if not exists public.expense_recon_decisions (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid references public.finance_movements(id) on delete cascade,
  paperless_expense_id uuid references public.paperless_expenses(id) on delete cascade,
  group_id uuid,
  decision text not null check (decision in (
    'confirm_match', 'reject_match',                                  -- movement(s) ↔ expense
    'private', 'no_invoice', 'invoice_requested', 'uploaded',         -- a movement without an invoice
    'paid_private', 'cash', 'duplicate')),                           -- a Paperless expense without a payment
  reason text check (reason is null or length(reason) <= 300),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid,
  constraint expense_recon_decisions_target check (
    case
      when decision in ('confirm_match', 'reject_match') then movement_id is not null and paperless_expense_id is not null
      when decision in ('private', 'no_invoice', 'invoice_requested', 'uploaded') then movement_id is not null and paperless_expense_id is null
      else movement_id is null and paperless_expense_id is not null
    end),
  constraint expense_recon_decisions_reason check (decision <> 'no_invoice' or length(coalesce(trim(reason), '')) > 0)
);
create index if not exists expense_recon_decisions_mv_idx on public.expense_recon_decisions (movement_id) where revoked_at is null;
create index if not exists expense_recon_decisions_pe_idx on public.expense_recon_decisions (paperless_expense_id) where revoked_at is null;

-- ── "סגור חודש": snapshot per month (edits stay allowed and are logged) ──
create table if not exists public.expense_recon_months (
  id uuid primary key default gen_random_uuid(),
  month text not null unique check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  closed_at timestamptz not null default now(),
  closed_by uuid default auth.uid(),
  snapshot jsonb not null,
  updated_at timestamptz not null default now()
);

-- ── RLS: admin only ──
alter table public.paperless_expenses enable row level security;
alter table public.paperless_expense_syncs enable row level security;
alter table public.supplier_aliases enable row level security;
alter table public.expense_recon_decisions enable row level security;
alter table public.expense_recon_months enable row level security;
revoke all on public.paperless_expenses, public.paperless_expense_syncs, public.supplier_aliases,
  public.expense_recon_decisions, public.expense_recon_months from anon, authenticated;
grant select on public.paperless_expenses, public.paperless_expense_syncs to authenticated;
grant select, insert, delete on public.supplier_aliases to authenticated;
grant select, insert, update on public.expense_recon_decisions to authenticated;
grant select, insert, update on public.expense_recon_months to authenticated;

drop policy if exists paperless_expenses_admin on public.paperless_expenses;
create policy paperless_expenses_admin on public.paperless_expenses for select to authenticated
  using (public.current_user_role() = 'admin');
drop policy if exists paperless_expense_syncs_admin on public.paperless_expense_syncs;
create policy paperless_expense_syncs_admin on public.paperless_expense_syncs for select to authenticated
  using (public.current_user_role() = 'admin');
drop policy if exists supplier_aliases_admin on public.supplier_aliases;
create policy supplier_aliases_admin on public.supplier_aliases for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists expense_recon_decisions_admin on public.expense_recon_decisions;
create policy expense_recon_decisions_admin on public.expense_recon_decisions for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists expense_recon_months_admin on public.expense_recon_months;
create policy expense_recon_months_admin on public.expense_recon_months for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- a decision row itself never changes except being revoked once (append-only log)
create or replace function public.bhr_expense_recon_decision_guard() returns trigger language plpgsql as $$
begin
  if old.revoked_at is not null then raise exception 'ההחלטה כבר בוטלה' using errcode = '42501'; end if;
  if (to_jsonb(new) - 'revoked_at' - 'revoked_by') is distinct from (to_jsonb(old) - 'revoked_at' - 'revoked_by') or new.revoked_at is null then
    raise exception 'ניתן רק לבטל החלטה' using errcode = '42501';
  end if;
  new.revoked_by := coalesce(new.revoked_by, auth.uid());
  return new;
end $$;
drop trigger if exists trg_expense_recon_decision_guard on public.expense_recon_decisions;
create trigger trg_expense_recon_decision_guard before update on public.expense_recon_decisions
  for each row execute function public.bhr_expense_recon_decision_guard();

create or replace function public.bhr_expense_recon_month_stamp() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists trg_expense_recon_month_stamp on public.expense_recon_months;
create trigger trg_expense_recon_month_stamp before update on public.expense_recon_months
  for each row execute function public.bhr_expense_recon_month_stamp();

-- ── audit (every decision, alias and month close is in יומן שינויים) ──
alter table public.audit_log drop constraint if exists audit_log_table_name_check;
alter table public.audit_log add constraint audit_log_table_name_check check (table_name = any (array[
  'transactions', 'billing_events', 'clients', 'hours_log', 'attendance_absences', 'attendance_month_approvals', 'attendance_log',
  'cashflow_expenses', 'cashflow_bank_balances', 'cashflow_settings', 'cashflow_scenario_items', 'finance_categories', 'finance_category_rules',
  'expense_recon_decisions', 'expense_recon_months', 'supplier_aliases']));
drop trigger if exists bhr_audit_expense_recon_decisions on public.expense_recon_decisions;
create trigger bhr_audit_expense_recon_decisions after insert or update or delete on public.expense_recon_decisions
  for each row execute function public.bhr_audit_row();
drop trigger if exists bhr_audit_expense_recon_months on public.expense_recon_months;
create trigger bhr_audit_expense_recon_months after insert or update or delete on public.expense_recon_months
  for each row execute function public.bhr_audit_row();
drop trigger if exists bhr_audit_supplier_aliases on public.supplier_aliases;
create trigger bhr_audit_supplier_aliases after insert or update or delete on public.supplier_aliases
  for each row execute function public.bhr_audit_row();

-- ── bhr_audit_row (Repair 69): + label branches for expense_recon_decisions / expense_recon_months / supplier_aliases; rest verbatim ──
CREATE OR REPLACE FUNCTION public.bhr_audit_row()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_old     jsonb;
  v_new     jsonb;
  v_changes jsonb := '{}'::jsonb;
  v_ign     text[] := array['updated_at', 'created_at'];
  k         text;
  ck        text;
  v_row_id  uuid;
  v_parent  uuid;
  v_bkey    text;
  v_label   text;
  v_parent_name text;
  v_actor   uuid;
  v_actor_name text;
  v_base    jsonb;
begin
  -- A logging failure must never roll back business data.
  begin
    if TG_OP = 'DELETE' then
      v_old := to_jsonb(OLD);
    elsif TG_OP = 'INSERT' then
      v_new := to_jsonb(NEW);
    else
      v_old := to_jsonb(OLD);
      v_new := to_jsonb(NEW);
    end if;
    v_base := coalesce(v_new, v_old);

    if TG_OP = 'UPDATE' then
      for k in select jsonb_object_keys(v_new) loop
        continue when k = any (v_ign);
        if (v_old -> k) is distinct from (v_new -> k) then
          if k = 'custom_fields'
             and jsonb_typeof(v_old -> k) = 'object' and jsonb_typeof(v_new -> k) = 'object' then
            for ck in
              select x from (
                select jsonb_object_keys(v_old -> k) x
                union
                select jsonb_object_keys(v_new -> k)
              ) u
            loop
              if ((v_old -> k) -> ck) is distinct from ((v_new -> k) -> ck) then
                v_changes := v_changes || jsonb_build_object(
                  'custom_fields.' || ck,
                  jsonb_build_object('old', (v_old -> k) -> ck, 'new', (v_new -> k) -> ck));
              end if;
            end loop;
          else
            v_changes := v_changes || jsonb_build_object(
              k, jsonb_build_object('old', v_old -> k, 'new', v_new -> k));
          end if;
        end if;
      end loop;
      if v_changes = '{}'::jsonb then
        return null;   -- no real change → no noise
      end if;
    else
      v_changes := v_base - v_ign;
    end if;

    v_row_id := (v_base ->> 'id')::uuid;
    if TG_TABLE_NAME = 'billing_events' then
      v_parent := (v_base ->> 'transaction_id')::uuid;
      v_bkey   := (v_base ->> 'transaction_id') || ':' || (v_base ->> 'event_index');
      select client_name into v_parent_name from public.transactions where id = v_parent;
      v_label  := coalesce(v_parent_name, '') || ' · ' || coalesce(v_base ->> 'description', '');
    elsif TG_TABLE_NAME = 'transactions' then
      v_parent := nullif(v_base ->> 'client_id', '')::uuid;
      v_bkey   := v_row_id::text;
      v_label  := coalesce(v_base ->> 'client_name', '') || ' · '
                  || coalesce(v_base ->> 'position_name', v_base ->> 'service_type', '');
    elsif TG_TABLE_NAME = 'hours_log' then
      v_parent := nullif(v_base ->> 'client_id', '')::uuid;
      v_bkey   := v_row_id::text;
      v_label  := coalesce(v_base ->> 'client_name', '') || ' · '
                  || coalesce(v_base ->> 'visit_date', '') || ' · ' || coalesce(v_base ->> 'hours', '') || ' ש׳';
    elsif TG_TABLE_NAME = 'attendance_absences' then
      -- Repair 52
      v_parent := nullif(v_base ->> 'profile_id', '')::uuid;
      v_bkey   := (v_base ->> 'profile_id') || ':' || (v_base ->> 'work_date');
      select full_name into v_parent_name from public.profiles where id = v_parent;
      v_label  := coalesce(v_parent_name, '') || ' · היעדרות · ' || to_char((v_base ->> 'work_date')::date, 'DD/MM/YYYY');
    elsif TG_TABLE_NAME = 'attendance_month_approvals' then
      -- Repair 52: request / approve / reopen / changed after approval
      v_parent := nullif(v_base ->> 'profile_id', '')::uuid;
      v_bkey   := (v_base ->> 'profile_id') || ':' || (v_base ->> 'month');
      select full_name into v_parent_name from public.profiles where id = v_parent;
      v_label  := coalesce(v_parent_name, '') || ' · אישור דוח נוכחות · ' || to_char((v_base ->> 'month')::date, 'MM/YYYY');
    elsif TG_TABLE_NAME = 'cashflow_bank_balances' then
      -- Repair 62
      v_parent := null;
      v_bkey   := v_row_id::text;
      v_label  := 'יתרת בנק · ' || to_char((v_base ->> 'as_of')::date, 'DD/MM/YYYY');
    elsif TG_TABLE_NAME = 'cashflow_settings' then
      -- Repair 62
      v_parent := null;
      v_bkey   := v_row_id::text;
      v_label  := 'הגדרות תזרים';
    elsif TG_TABLE_NAME = 'cashflow_scenario_items' then
      -- Repair 63
      v_parent := nullif(v_base ->> 'expense_id', '')::uuid;
      v_bkey   := v_row_id::text;
      select name into v_parent_name from public.cashflow_expenses where id = v_parent;
      v_label  := 'תרחיש · ' || coalesce(v_parent_name, '');
    elsif TG_TABLE_NAME = 'finance_category_rules' then
      -- Repair 68
      v_parent := null;
      v_bkey   := v_row_id::text;
      v_label  := 'כלל סיווג · ' || coalesce(v_base ->> 'pattern', '');
    elsif TG_TABLE_NAME = 'expense_recon_decisions' then
      -- Repair 69
      v_parent := coalesce(nullif(v_base ->> 'movement_id', ''), nullif(v_base ->> 'paperless_expense_id', ''))::uuid;
      v_bkey   := v_row_id::text;
      select coalesce((select description || ' · ' || to_char(txn_date, 'DD/MM/YYYY') || ' · ₪' || amount::text from public.finance_movements where id = nullif(v_base ->> 'movement_id', '')::uuid), '')
          || coalesce(' ↔ ' || (select supplier || ' ' || coalesce(doc_number, '') from public.paperless_expenses where id = nullif(v_base ->> 'paperless_expense_id', '')::uuid), '')
        into v_parent_name;
      v_label  := 'התאמת הוצאות · ' || case v_base ->> 'decision'
          when 'confirm_match' then 'אושרה התאמה' when 'reject_match' then 'התאמה נדחתה' when 'private' then 'פרטי'
          when 'no_invoice' then 'לא דורש חשבונית' when 'invoice_requested' then 'בקשת חשבונית מהספק' when 'uploaded' then 'הועלה לפייפרלס'
          when 'paid_private' then 'שולם מהחשבון הפרטי' when 'cash' then 'מזומן' when 'duplicate' then 'כפילות' else v_base ->> 'decision' end
        || case when v_base ->> 'revoked_at' is not null then ' (בוטל)' else '' end || ' · ' || coalesce(v_parent_name, '');
    elsif TG_TABLE_NAME = 'expense_recon_months' then
      -- Repair 69
      v_parent := null;
      v_bkey   := v_base ->> 'month';
      v_label  := 'התאמת הוצאות · סגירת חודש ' || coalesce(substr(v_base ->> 'month', 6, 2) || '/' || substr(v_base ->> 'month', 1, 4), '');
    elsif TG_TABLE_NAME = 'supplier_aliases' then
      -- Repair 69
      v_parent := null;
      v_bkey   := v_row_id::text;
      v_label  := 'כינוי ספק · ' || coalesce(v_base ->> 'merchant_norm', '') || ' ↔ ' || coalesce(v_base ->> 'supplier_name', v_base ->> 'supplier_key', '');
    else
      v_parent := null;
      v_bkey   := v_row_id::text;
      v_label  := v_base ->> 'name';
    end if;

    v_actor := auth.uid();
    if v_actor is not null then
      select full_name into v_actor_name from public.profiles where id = v_actor;
    else
      -- Repair 55: a write made on an employee's behalf through her fill link
      v_actor_name := nullif(current_setting('bhr.audit_actor_name', true), '');
    end if;

    insert into public.audit_log
      (actor_id, actor_name, table_name, row_id, parent_id, business_key, action, row_label, changes)
    values
      (v_actor, v_actor_name, TG_TABLE_NAME, v_row_id, v_parent, v_bkey, lower(TG_OP), v_label, v_changes);
  exception when others then
    raise warning 'bhr_audit_row failed (%): %', TG_TABLE_NAME, sqlerrm;
  end;
  return null;
end;
$function$;
