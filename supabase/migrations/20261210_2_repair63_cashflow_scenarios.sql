-- Repair 63 (Oren 2026-12-10) — תזרים: "what-if" savings scenarios + the optional expense tag.
-- Adds: cashflow_expenses.tag (+ seed of the tags), table cashflow_scenario_items (ADMIN ONLY, audited — a DRAFT that
-- never changes a real expense), cashflow_apply_scenario() (applies the draft to the real expenses atomically and
-- clears it). Nothing existing changes except: audit_log's table_name CHECK gains the new table, and bhr_audit_row
-- gains a label branch for it ("תרחיש · <expense name>").

-- ── tag (optional; groups subscriptions for the "כפילות אפשרית" insight) ──
alter table public.cashflow_expenses add column if not exists tag text null;
alter table public.cashflow_expenses drop constraint if exists cashflow_expenses_tag_check;
alter table public.cashflow_expenses add constraint cashflow_expenses_tag_check check (tag is null or tag ~ '^[a-z_]{1,30}$');

update public.cashflow_expenses set tag = v.tag
from (values
  ('ai', 'Claude%'), ('ai', 'OpenAI%'), ('ai', 'Perplexity%'),
  ('video', 'Zoom%'),
  ('office', 'Microsoft 365%'),
  ('telecom', 'סלקום%'), ('telecom', 'HOT%'), ('telecom', 'פלאפון%'),
  ('job_board', 'AllJobs%'), ('job_board', 'דרושים%')
) as v(tag, pat)
where public.cashflow_expenses.name like v.pat and public.cashflow_expenses.tag is null;

-- ── scenario items ──
create table if not exists public.cashflow_scenario_items (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null unique references public.cashflow_expenses(id) on delete cascade,
  action text not null check (action in ('pause', 'amount')),
  from_month date not null check (extract(day from from_month) = 1),
  new_amount_agorot bigint null check (new_amount_agorot is null or new_amount_agorot >= 0),
  created_by uuid null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cashflow_scenario_items_amount check ((action = 'amount') = (new_amount_agorot is not null))
);

drop trigger if exists trg_cashflow_scenario_items_updated_at on public.cashflow_scenario_items;
create trigger trg_cashflow_scenario_items_updated_at before update on public.cashflow_scenario_items
  for each row execute function public.update_updated_at();

-- An amount change is only meaningful for a recurring expense (monthly / bimonthly / quarterly / annual).
create or replace function public.bhr_cashflow_scenario_guard()
 returns trigger language plpgsql set search_path to 'public' as $$
declare v_freq text;
begin
  if new.action = 'amount' then
    select frequency into v_freq from public.cashflow_expenses where id = new.expense_id;
    if v_freq not in ('monthly', 'bimonthly', 'quarterly', 'annual') then
      raise exception 'שינוי סכום אפשרי רק להוצאה חוזרת (חודשית, דו-חודשית, רבעונית או שנתית)' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_cashflow_scenario_guard on public.cashflow_scenario_items;
create trigger trg_cashflow_scenario_guard before insert or update on public.cashflow_scenario_items
  for each row execute function public.bhr_cashflow_scenario_guard();

alter table public.cashflow_scenario_items enable row level security;
revoke all on public.cashflow_scenario_items from anon;
grant select, insert, update, delete on public.cashflow_scenario_items to authenticated;
drop policy if exists cashflow_scenario_items_admin_all on public.cashflow_scenario_items;
create policy cashflow_scenario_items_admin_all on public.cashflow_scenario_items for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- ── audit ──
alter table public.audit_log drop constraint if exists audit_log_table_name_check;
alter table public.audit_log add constraint audit_log_table_name_check check (table_name = any (array[
  'transactions','billing_events','clients','hours_log','attendance_absences','attendance_month_approvals','attendance_log',
  'cashflow_expenses','cashflow_bank_balances','cashflow_settings','cashflow_scenario_items']));
drop trigger if exists bhr_audit_cashflow_scenario_items on public.cashflow_scenario_items;
create trigger bhr_audit_cashflow_scenario_items after insert or update or delete on public.cashflow_scenario_items
  for each row execute function public.bhr_audit_row();

-- ── apply the scenario to the real expenses, then clear it (one transaction; runs under the caller's RLS) ──
-- pause from X  → end_month = X − 1 month (an expense that has not started by X is deactivated instead).
-- amount from X → X ≤ start: the amount itself changes; otherwise the row ends at X − 1 and a copy starts at the first
--                 occurrence ≥ X (same phase for bimonthly / quarterly / annual) with the new amount and the same end.
-- Mirrored by applyScenario() in src/lib/cashflowPlan.ts (the forecast of the scenario = the forecast after applying).
create or replace function public.cashflow_apply_scenario()
 returns jsonb language plpgsql set search_path to 'public' as $$
declare
  r record;
  v_prev date;
  v_step int;
  v_diff int;
  v_first date;
  v_paused int := 0;
  v_changed int := 0;
  v_split int := 0;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'אין הרשאה' using errcode = '42501';
  end if;
  for r in
    select s.action, s.from_month, s.new_amount_agorot, e.*
    from public.cashflow_scenario_items s join public.cashflow_expenses e on e.id = s.expense_id
    order by s.created_at
    for update of s, e
  loop
    v_prev := (r.from_month - interval '1 month')::date;
    if r.action = 'pause' then
      if r.from_month <= r.start_month then
        update public.cashflow_expenses set active = false where id = r.id;
      elsif r.end_month is null or r.end_month > v_prev then
        update public.cashflow_expenses set end_month = v_prev where id = r.id;
      end if;
      v_paused := v_paused + 1;
    else
      if r.from_month <= r.start_month then
        update public.cashflow_expenses set amount_agorot = r.new_amount_agorot where id = r.id;
        v_changed := v_changed + 1;
      else
        v_step := case r.frequency when 'monthly' then 1 when 'bimonthly' then 2 when 'quarterly' then 3 else 12 end;
        v_diff := (extract(year from r.from_month)::int * 12 + extract(month from r.from_month)::int)
                - (extract(year from r.start_month)::int * 12 + extract(month from r.start_month)::int);
        v_first := (r.start_month + make_interval(months => ((v_diff + v_step - 1) / v_step) * v_step))::date;
        if r.end_month is null or r.end_month > v_prev then
          update public.cashflow_expenses set end_month = v_prev where id = r.id;
        end if;
        if r.end_month is null or v_first <= r.end_month then
          insert into public.cashflow_expenses
            (name, category, amount_agorot, includes_vat, frequency, day_of_month, start_month, end_month,
             installments_count, review_note, active, tag)
          values (r.name, r.category, r.new_amount_agorot, r.includes_vat, r.frequency, r.day_of_month, v_first, r.end_month,
             null, r.review_note, r.active, r.tag);
          v_split := v_split + 1;
        end if;
        v_changed := v_changed + 1;
      end if;
    end if;
  end loop;
  delete from public.cashflow_scenario_items where true;
  return jsonb_build_object('paused', v_paused, 'changed', v_changed, 'new_rows', v_split);
end $$;
revoke all on function public.cashflow_apply_scenario() from public, anon;
grant execute on function public.cashflow_apply_scenario() to authenticated;

-- ── bhr_audit_row (Repair 63): + label branch for cashflow_scenario_items; rest verbatim ──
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
