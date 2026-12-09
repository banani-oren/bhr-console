-- Repair 62 — תזרים מזומנים (cash flow). Oren 2026-12-09: "עכשיו אני רוצה להתחיל לנהל תזרים עם הקונסול."
-- Three ADMIN-ONLY tables (RLS: admin all; מנהלה / recruiter / anon nothing), audited by bhr_audit_row,
-- plus the seed of Oren's fixed expenses (idempotent by name) and the single settings row.
-- Nothing existing changes except: audit_log's table_name CHECK gains the three tables, and bhr_audit_row
-- gains two label branches (appended at the end of this file, the rest of the function verbatim).

-- ── cashflow_expenses ──────────────────────────────────────────────────────
create table if not exists public.cashflow_expenses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  category text not null check (category in
    ('business_fixed','payroll','taxes','subscriptions','job_boards','vehicle','private')),
  amount_agorot bigint not null check (amount_agorot >= 0),
  includes_vat boolean not null default false,
  frequency text not null check (frequency in
    ('monthly','bimonthly','quarterly','annual','one_time','installments')),
  -- 1–31: a day past the month's end is paid on its last day (the seed has Claude on the 30th).
  day_of_month smallint not null default 1 check (day_of_month between 1 and 31),
  start_month date not null check (extract(day from start_month) = 1),
  end_month date null check (end_month is null or extract(day from end_month) = 1),
  installments_count smallint null check (installments_count is null or installments_count between 1 and 120),
  review_note text null check (review_note is null or length(review_note) <= 500),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cashflow_expenses_end_after_start check (end_month is null or end_month >= start_month),
  constraint cashflow_expenses_installments check (
    (frequency = 'installments') = (installments_count is not null))
);

-- ── cashflow_bank_balances ─────────────────────────────────────────────────
create table if not exists public.cashflow_bank_balances (
  id uuid primary key default gen_random_uuid(),
  as_of date not null,
  amount_agorot bigint not null,               -- signed: an overdraft is negative
  note text null check (note is null or length(note) <= 300),
  created_by uuid null references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists cashflow_bank_balances_as_of on public.cashflow_bank_balances (as_of desc, created_at desc);

-- ── cashflow_settings (single row) ─────────────────────────────────────────
create table if not exists public.cashflow_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),
  vat_rate_bp integer not null default 1800 check (vat_rate_bp between 0 and 10000),
  advance_tax_rate_bp integer not null default 1100 check (advance_tax_rate_bp between 0 and 10000),
  tax_payment_day smallint not null default 15 check (tax_payment_day between 1 and 31),
  salary_payment_day smallint not null default 9 check (salary_payment_day between 1 and 31),
  include_overdue_in_current_month boolean not null default true,
  include_planned_not_invoiced boolean not null default true,
  updated_at timestamptz not null default now()
);

-- ── updated_at ─────────────────────────────────────────────────────────────
drop trigger if exists trg_cashflow_expenses_updated_at on public.cashflow_expenses;
create trigger trg_cashflow_expenses_updated_at before update on public.cashflow_expenses
  for each row execute function public.update_updated_at();
drop trigger if exists trg_cashflow_settings_updated_at on public.cashflow_settings;
create trigger trg_cashflow_settings_updated_at before update on public.cashflow_settings
  for each row execute function public.update_updated_at();

-- ── RLS: admin only ────────────────────────────────────────────────────────
alter table public.cashflow_expenses enable row level security;
alter table public.cashflow_bank_balances enable row level security;
alter table public.cashflow_settings enable row level security;

revoke all on public.cashflow_expenses, public.cashflow_bank_balances, public.cashflow_settings from anon;
grant select, insert, update, delete on public.cashflow_expenses, public.cashflow_bank_balances to authenticated;
grant select, update on public.cashflow_settings to authenticated;

drop policy if exists cashflow_expenses_admin_all on public.cashflow_expenses;
create policy cashflow_expenses_admin_all on public.cashflow_expenses for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists cashflow_bank_balances_admin_all on public.cashflow_bank_balances;
create policy cashflow_bank_balances_admin_all on public.cashflow_bank_balances for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists cashflow_settings_admin_all on public.cashflow_settings;
create policy cashflow_settings_admin_all on public.cashflow_settings for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- ── audit ──────────────────────────────────────────────────────────────────
alter table public.audit_log drop constraint if exists audit_log_table_name_check;
alter table public.audit_log add constraint audit_log_table_name_check check (table_name = any (array[
  'transactions','billing_events','clients','hours_log','attendance_absences','attendance_month_approvals','attendance_log',
  'cashflow_expenses','cashflow_bank_balances','cashflow_settings']));

drop trigger if exists bhr_audit_cashflow_expenses on public.cashflow_expenses;
create trigger bhr_audit_cashflow_expenses after insert or update or delete on public.cashflow_expenses
  for each row execute function public.bhr_audit_row();
drop trigger if exists bhr_audit_cashflow_bank_balances on public.cashflow_bank_balances;
create trigger bhr_audit_cashflow_bank_balances after insert or update or delete on public.cashflow_bank_balances
  for each row execute function public.bhr_audit_row();
drop trigger if exists bhr_audit_cashflow_settings on public.cashflow_settings;
create trigger bhr_audit_cashflow_settings after insert or update or delete on public.cashflow_settings
  for each row execute function public.bhr_audit_row();

-- ── settings row ───────────────────────────────────────────────────────────
insert into public.cashflow_settings (singleton) values (true) on conflict (singleton) do nothing;

-- ── seed (Part D) — idempotent by name; amounts in agorot ─────────────────
insert into public.cashflow_expenses
  (name, category, amount_agorot, frequency, day_of_month, includes_vat, start_month, installments_count, review_note)
select v.name, v.category, v.amount_agorot, v.frequency, v.day_of_month, v.includes_vat, v.start_month::date, v.installments_count, v.review_note
from (values
  ('מגדל – החזר הלוואה 1',               'business_fixed',  17000::bigint, 'monthly',       1, false, '2026-12-01', null::smallint, null::text),
  ('מגדל – החזר הלוואה 2',               'business_fixed',  49900, 'monthly',      1, false, '2026-12-01', null, null),
  ('חיסכון עסקי',                         'business_fixed', 300000, 'monthly',      1, false, '2026-12-01', null, null),
  ('עומר – ייעוץ עסקי',                   'business_fixed', 360000, 'monthly',     10, true,  '2026-12-01', null, null),
  ('עידית – רואת חשבון',                  'business_fixed',  28900, 'monthly',     10, true,  '2026-12-01', null, null),
  ('שכ"ד משרד',                           'business_fixed', 250000, 'monthly',      1, true,  '2026-12-01', null, 'המעבר למנחם בגין 44 – לעדכן סכום'),
  ('חשמל ומים – משרד',                    'business_fixed',  50000, 'monthly',     15, true,  '2026-12-01', null, null),
  ('ארנונה (אשראי)',                      'business_fixed',  90000, 'monthly',      2, false, '2026-12-01', null, null),
  ('משכורת אורן',                         'payroll',       1500000, 'monthly',      9, false, '2026-12-01', null, null),
  ('מגדל – ביטוח חיים',                   'payroll',         28900, 'monthly',      1, false, '2026-12-01', null, null),
  ('מגדל – פנסיה',                        'payroll',        181600, 'monthly',      1, false, '2026-12-01', null, null),
  ('הראל – קרן השתלמות',                  'payroll',        155000, 'monthly',      1, false, '2026-12-01', null, null),
  ('הראל – גמל להשקעה',                   'payroll',        200000, 'monthly',      1, false, '2026-12-01', null, null),
  ('משכורת נועה',                         'payroll',       1200000, 'monthly',      9, false, '2026-12-01', null, null),
  ('פנסיה נועה',                          'payroll',        160000, 'monthly',      9, false, '2026-12-01', null, null),
  ('מס הכנסה',                            'taxes',         1400000, 'monthly',     15, false, '2026-12-01', null, 'לבדוק עם עידית: ניכויים משכר או הסדר'),
  ('ביטוח לאומי',                         'taxes',          800000, 'monthly',     15, false, '2026-12-01', null, null),
  ('LinkedIn Recruiter',                  'subscriptions',   57000, 'monthly',     24, false, '2026-12-01', null, null),
  ('Claude (Anthropic)',                  'subscriptions',   31000, 'monthly',     30, false, '2026-12-01', null, null),
  ('Microsoft 365',                       'subscriptions',   21000, 'monthly',      4, false, '2026-12-01', null, 'כמה מנויים – לפרק'),
  ('Perplexity',                          'subscriptions',    6500, 'monthly',     19, false, '2026-12-01', null, null),
  ('OpenAI (ChatGPT)',                    'subscriptions',    6400, 'monthly',     15, false, '2026-12-01', null, null),
  ('iCloud',                              'subscriptions',    4000, 'monthly',     13, false, '2026-12-01', null, null),
  ('וואנגוס',                             'subscriptions',    4000, 'monthly',     12, true,  '2026-12-01', null, null),
  ('VORT',                                'subscriptions',    9900, 'monthly',      1, true,  '2026-12-01', null, null),
  ('פיירוגס',                             'subscriptions',   12500, 'monthly',      8, true,  '2026-12-01', null, 'לא נמצא חיוב מאז 06/2026 – לבדוק אם בוטל'),
  ('Zoom',                                'subscriptions',   52400, 'annual',      25, false, '2027-06-01', null, null),
  ('סלקום',                               'subscriptions',   13000, 'monthly',     28, true,  '2026-12-01', null, null),
  ('HOT',                                 'subscriptions',   16000, 'monthly',     28, true,  '2026-12-01', null, 'רק 40 ₪ עסקי'),
  ('פלאפון',                              'subscriptions',    4000, 'monthly',     28, true,  '2026-12-01', null, null),
  ('דרושים (שקנאי נט) – חבילה שנתית',     'job_boards',    1624900, 'installments', 7, true,  '2027-01-01', 5,    'תאריך חידוש לבדיקה'),
  ('AllJobs – חשבונית 8825679 (פתוחה)',   'job_boards',    1401800, 'installments',15, true,  '2026-12-01', 3,    'מספר תשלומים לבדיקה'),
  ('דלק וחניה',                           'vehicle',         90000, 'monthly',     15, true,  '2026-12-01', null, 'הערכה לפי אוגוסט'),
  ('הו"ק לרועי',                          'private',        630000, 'monthly',      1, false, '2026-12-01', null, null),
  ('חיסכון פרטי',                         'private',         30000, 'monthly',      1, false, '2026-12-01', null, null)
) as v(name, category, amount_agorot, frequency, day_of_month, includes_vat, start_month, installments_count, review_note)
where not exists (select 1 from public.cashflow_expenses e where e.name = v.name);

-- ── bhr_audit_row (Repair 62): + label branches for cashflow_bank_balances / cashflow_settings; rest verbatim ──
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
