-- Repair 68 — bank + credit-card movements ("לאן הלך הכסף החודש") and card-paid expenses.
-- Oren 12/12/2026: "אני רוצה שתראה לי בחלונית תזרים 'לאן הלך הכסף החודש' לפי קטגוריות … לא להתחייב — לראות איפה אני יכול לשפר."
-- ADMIN-ONLY tables (RLS: admin; מנהלה / recruiter / anon nothing). No account number is ever stored: the business
-- account is identified by its last digits in finance_sync_settings; cards by their last 4 digits only.
-- Additive only: cashflow_expenses gains payment_method / card_ref / match_pattern (default 'bank' = today's behaviour),
-- ms_mail_connections gains granted_scopes, get_my_mail_connection() returns it (+ files_ok).

-- ── categories ─────────────────────────────────────────────────────────────
create table if not exists public.finance_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 1 and 80),
  savable boolean not null default false,
  sort smallint not null default 100,
  hint text null check (hint is null or length(hint) <= 200),
  created_at timestamptz not null default now()
);

-- ── rules ──────────────────────────────────────────────────────────────────
create table if not exists public.finance_category_rules (
  id uuid primary key default gen_random_uuid(),
  pattern text not null check (length(btrim(pattern)) between 1 and 120),
  -- description = case-insensitive substring of the description; provider_category = of MAX קטגוריה / Cal ענף;
  -- merchant = equals the normalised merchant (rules created from the "לא משויך" drill)
  match_field text not null default 'description' check (match_field in ('description','provider_category','merchant')),
  source text null check (source is null or source in ('bank','max','cal','amex')),
  from_date date null,
  category_id uuid not null references public.finance_categories(id) on delete cascade,
  priority integer not null default 10,
  created_by uuid null references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists finance_category_rules_unique
  on public.finance_category_rules (lower(pattern), match_field, coalesce(source, ''), coalesce(from_date, '1900-01-01'::date));

-- ── sync runs ──────────────────────────────────────────────────────────────
create table if not exists public.finance_sync_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null check (trigger in ('local','sync')),
  started_at timestamptz not null default now(),
  finished_at timestamptz null,
  files_seen integer not null default 0,
  files_imported integer not null default 0,
  files_skipped jsonb not null default '{}'::jsonb,   -- {duplicate, private, unparsed, unchanged, ignored}
  rows_inserted integer not null default 0,
  rows_duplicate integer not null default 0,
  errors jsonb not null default '[]'::jsonb,
  created_by uuid null references public.profiles(id) on delete set null
);

-- ── movements ──────────────────────────────────────────────────────────────
create table if not exists public.finance_movements (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('bank','max','cal','amex')),
  account_ref text not null check (account_ref = 'mizrahi-business' or account_ref ~ '^[0-9]{4}$'),
  txn_date date not null,
  charge_date date not null,
  description text not null,
  merchant_norm text not null,
  amount numeric(14,2) not null,                 -- > 0 money out, < 0 refund / credit
  currency text not null default 'ILS',
  original_amount numeric(14,2) null,
  original_currency text null,
  provider_category text null,
  kind text not null check (kind in ('spend','income','card_settlement','transfer','balance_row')),
  category_id uuid null references public.finance_categories(id) on delete set null,
  dedupe_key text not null unique,
  sync_run_id uuid null references public.finance_sync_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists finance_movements_charge on public.finance_movements (charge_date);
create index if not exists finance_movements_merchant on public.finance_movements (merchant_norm);
drop trigger if exists trg_finance_movements_updated_at on public.finance_movements;
create trigger trg_finance_movements_updated_at before update on public.finance_movements
  for each row execute function public.update_updated_at();

-- ── files seen by the sync (skip unchanged by eTag / content hash) ─────────
create table if not exists public.finance_sync_files (
  path text primary key,
  etag text null,
  sha1 text null,
  status text not null check (status in ('ok','private','unparsed','ignored')),
  rows integer not null default 0,
  last_run_id uuid null references public.finance_sync_runs(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ── settings (one row) ─────────────────────────────────────────────────────
create table if not exists public.finance_sync_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),
  business_account_suffix text not null default '' check (business_account_suffix ~ '^[0-9]{0,4}$'),
  private_cards text[] not null default '{}',
  folder_path text not null default 'BANANI HR/BHR OFFICE/FINANCE',
  folder_url text null,
  drive_id text null,
  folder_item_id text null,
  last_synced_at timestamptz null,
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_finance_sync_settings_updated_at on public.finance_sync_settings;
create trigger trg_finance_sync_settings_updated_at before update on public.finance_sync_settings
  for each row execute function public.update_updated_at();

-- ── cashflow_expenses: how an expense leaves the bank (Part F) ──────────────
alter table public.cashflow_expenses add column if not exists payment_method text not null default 'bank';
alter table public.cashflow_expenses add column if not exists card_ref text null;
alter table public.cashflow_expenses add column if not exists match_pattern text null;
alter table public.cashflow_expenses drop constraint if exists cashflow_expenses_payment_method_check;
alter table public.cashflow_expenses add constraint cashflow_expenses_payment_method_check check (
  payment_method in ('bank','card')
  and ((payment_method = 'card') = (card_ref is not null))
  and (card_ref is null or card_ref ~ '^(max|cal|amex):[0-9]{4}$')
  and (match_pattern is null or length(match_pattern) between 1 and 120));

-- ── Outlook: which scopes Microsoft granted (files sync needs Files.Read.All) ──
alter table public.ms_mail_connections add column if not exists granted_scopes text null;
create or replace function public.get_my_mail_connection()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'mail_connection_forbidden' using errcode = '42501';
  end if;
  return coalesce(
    (select jsonb_build_object('connected', true, 'ms_upn', c.ms_upn, 'connected_at', c.connected_at, 'last_error', c.last_error,
            'granted_scopes', c.granted_scopes,
            'files_ok', coalesce(c.granted_scopes, '') ~* '(^|\s)Files\.Read\.All(\s|$)')
       from public.ms_mail_connections c where c.profile_id = auth.uid()),
    jsonb_build_object('connected', false, 'ms_upn', null, 'connected_at', null, 'last_error', null, 'granted_scopes', null, 'files_ok', false)
  );
end;
$$;
revoke all on function public.get_my_mail_connection() from public, anon, authenticated, service_role;
grant execute on function public.get_my_mail_connection() to authenticated;

-- ── RLS: admin only ────────────────────────────────────────────────────────
alter table public.finance_categories enable row level security;
alter table public.finance_category_rules enable row level security;
alter table public.finance_sync_runs enable row level security;
alter table public.finance_movements enable row level security;
alter table public.finance_sync_files enable row level security;
alter table public.finance_sync_settings enable row level security;

revoke all on public.finance_categories, public.finance_category_rules, public.finance_sync_runs,
  public.finance_movements, public.finance_sync_files, public.finance_sync_settings from anon, authenticated;
grant select, insert, update on public.finance_categories to authenticated;
grant select, insert, update, delete on public.finance_category_rules to authenticated;
grant select, insert, update on public.finance_movements to authenticated;
grant select on public.finance_sync_runs, public.finance_sync_files to authenticated;
grant select, update on public.finance_sync_settings to authenticated;

drop policy if exists finance_categories_admin on public.finance_categories;
create policy finance_categories_admin on public.finance_categories for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists finance_category_rules_admin on public.finance_category_rules;
create policy finance_category_rules_admin on public.finance_category_rules for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists finance_movements_admin on public.finance_movements;
create policy finance_movements_admin on public.finance_movements for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists finance_sync_runs_admin on public.finance_sync_runs;
create policy finance_sync_runs_admin on public.finance_sync_runs for select to authenticated
  using (public.current_user_role() = 'admin');
drop policy if exists finance_sync_files_admin on public.finance_sync_files;
create policy finance_sync_files_admin on public.finance_sync_files for select to authenticated
  using (public.current_user_role() = 'admin');
drop policy if exists finance_sync_settings_admin on public.finance_sync_settings;
create policy finance_sync_settings_admin on public.finance_sync_settings for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- ── "לא משויך" → a category for a merchant: one rule + every movement of that merchant (past and future) ──
create or replace function public.finance_assign_merchant(p_merchant text, p_category uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare v_rule uuid; v_n integer;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'רק מנהל יכול לשייך קטגוריה' using errcode = '42501';
  end if;
  if p_merchant is null or length(btrim(p_merchant)) = 0 then
    raise exception 'שם בית העסק ריק' using errcode = '22023';
  end if;
  if not exists (select 1 from public.finance_categories where id = p_category) then
    raise exception 'קטגוריה לא קיימת' using errcode = '22023';
  end if;
  insert into public.finance_category_rules (pattern, match_field, source, from_date, category_id, priority)
  values (btrim(p_merchant), 'merchant', null, null, p_category, 100)
  on conflict (lower(pattern), match_field, coalesce(source, ''), coalesce(from_date, '1900-01-01'::date))
  do update set category_id = excluded.category_id, priority = 100
  returning id into v_rule;
  update public.finance_movements set category_id = p_category
   where merchant_norm = btrim(p_merchant) and kind in ('spend','transfer');
  get diagnostics v_n = row_count;
  return jsonb_build_object('rule_id', v_rule, 'movements', v_n);
end;
$$;
revoke all on function public.finance_assign_merchant(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.finance_assign_merchant(text, uuid) to authenticated;

-- ── audit: categories + rules (movements are imported in bulk — not audited; their category changes only through a rule) ──
alter table public.audit_log drop constraint if exists audit_log_table_name_check;
alter table public.audit_log add constraint audit_log_table_name_check check (table_name = any (array[
  'transactions','billing_events','clients','hours_log','attendance_absences','attendance_month_approvals','attendance_log',
  'cashflow_expenses','cashflow_bank_balances','cashflow_settings','cashflow_scenario_items',
  'finance_categories','finance_category_rules']));
drop trigger if exists bhr_audit_finance_categories on public.finance_categories;
create trigger bhr_audit_finance_categories after insert or update or delete on public.finance_categories
  for each row execute function public.bhr_audit_row();
drop trigger if exists bhr_audit_finance_category_rules on public.finance_category_rules;
create trigger bhr_audit_finance_category_rules after insert or update or delete on public.finance_category_rules
  for each row execute function public.bhr_audit_row();

-- ── seed: categories (idempotent by name) ──────────────────────────────────
insert into public.finance_categories (name, savable, sort, hint)
select v.name, v.savable, v.sort, v.hint from (values
  ('מסעדות וכיבוד', true, 1, 'ארוחות, קפה ומשלוחי אוכל בכרטיסים העסקיים'),
  ('פרטי בכרטיס העסקי', true, 2, 'קניות פרטיות שעברו בכרטיס העסקי'),
  ('מנויים ותוכנה', true, 3, 'מנויים חודשיים — לבדוק מה עדיין בשימוש ומה כפול'),
  ('לוחות דרושים ומערכות גיוס', true, 4, 'לוחות, LinkedIn ומערכות גיוס'),
  ('ביטוחים (לבדיקת כפילויות)', true, 5, 'ביטוחי חיים / בריאות — לבדוק כיסוי כפול'),
  ('ריבית ועמלות בנק', true, 6, 'ריבית על המינוס ועמלות — יורדות כשהחשבון בפלוס'),
  ('נסיעות, טיסות ובילוי', true, 7, 'טיסות, מלונות, כרטיסים, דלק וחניה'),
  ('ציוד ורכישות', true, 8, 'ציוד, ריהוט ורכישות חד-פעמיות'),
  ('חיסכון/קרן כספית', true, 9, 'כסף שיוצא לחיסכון כשהחשבון במינוס'),
  ('מסים ורשויות', false, 20, 'מע"מ, מס הכנסה, ביטוח לאומי, ניכויים, ארנונה'),
  ('שכר', false, 21, null),
  ('פנסיה וקופות', false, 22, null),
  ('הלוואות (החזר קרן)', false, 23, null),
  ('רואת חשבון ושירותים מקצועיים', false, 24, null),
  ('משרד, תקשורת ואחזקה', false, 25, null),
  ('לא משויך', false, 99, 'בתי עסק שעוד לא שויכו לקטגוריה')
) as v(name, savable, sort, hint)
where not exists (select 1 from public.finance_categories c where c.name = v.name);

-- ── seed: rules (from the merchants in the real files, 12/12/2026). Priority: specific > generic > provider fallback ──
insert into public.finance_category_rules (pattern, match_field, source, from_date, category_id, priority, created_by)
select v.pattern, v.field, v.source, v.from_date::date, c.id, v.priority, null
from (values
  -- parking / city parking before the generic "עיריית" tax rule
  ('חניה', 'description', null, null, 'נסיעות, טיסות ובילוי', 40),
  ('חנייה', 'description', null, null, 'נסיעות, טיסות ובילוי', 40),
  ('חניון', 'description', null, null, 'נסיעות, טיסות ובילוי', 40),
  ('פנגו', 'description', null, null, 'נסיעות, טיסות ובילוי', 40),
  -- taxes & authorities
  ('ביטוח לאומי', 'description', null, null, 'מסים ורשויות', 30),
  ('מע"מ', 'description', null, null, 'מסים ורשויות', 30),
  ('מעמ', 'description', null, null, 'מסים ורשויות', 30),
  ('מ. ע. מ.', 'description', null, null, 'מסים ורשויות', 30),
  ('מס הכנסה', 'description', null, null, 'מסים ורשויות', 30),
  ('ניכויים', 'description', null, null, 'מסים ורשויות', 30),
  ('ארנונה', 'description', null, null, 'מסים ורשויות', 30),
  ('עיריית', 'description', null, null, 'מסים ורשויות', 20),
  ('מס רווחי הון', 'description', null, null, 'מסים ורשויות', 30),
  -- payroll, pension
  ('תשלום משכורות', 'description', null, null, 'שכר', 30),
  ('הראל פנסיה', 'description', null, null, 'פנסיה וקופות', 30),
  ('מגדל מקפת', 'description', null, null, 'פנסיה וקופות', 30),
  -- insurance
  ('מגדל - ביטוח חיים', 'description', null, null, 'ביטוחים (לבדיקת כפילויות)', 30),
  ('הראל-ביטוח', 'description', null, null, 'ביטוחים (לבדיקת כפילויות)', 30),
  ('הראל חיים', 'description', null, null, 'ביטוחים (לבדיקת כפילויות)', 30),
  ('הפניקס ביטוח', 'description', null, null, 'ביטוחים (לבדיקת כפילויות)', 30),
  ('הפול', 'description', null, null, 'ביטוחים (לבדיקת כפילויות)', 30),
  ('ביטוח ישיר', 'description', null, null, 'ביטוחים (לבדיקת כפילויות)', 30),
  -- job boards / recruiting
  ('שקנאי', 'description', null, null, 'לוחות דרושים ומערכות גיוס', 30),
  ('דרושים', 'description', null, null, 'לוחות דרושים ומערכות גיוס', 30),
  ('alljobs', 'description', null, null, 'לוחות דרושים ומערכות גיוס', 30),
  ('המשאב האנושי', 'description', null, null, 'לוחות דרושים ומערכות גיוס', 30),
  ('linkedin', 'description', null, null, 'לוחות דרושים ומערכות גיוס', 30),
  -- subscriptions & software
  ('openai', 'description', null, null, 'מנויים ותוכנה', 30),
  ('claude', 'description', null, null, 'מנויים ותוכנה', 30),
  ('anthropic', 'description', null, null, 'מנויים ותוכנה', 30),
  ('apple.com', 'description', null, null, 'מנויים ותוכנה', 30),
  ('בי אר אן', 'description', null, null, 'מנויים ותוכנה', 30),
  ('microsoft', 'description', null, null, 'מנויים ותוכנה', 30),
  ('perplexity', 'description', null, null, 'מנויים ותוכנה', 30),
  ('canva', 'description', null, null, 'מנויים ותוכנה', 30),
  ('higgsfield', 'description', null, null, 'מנויים ותוכנה', 30),
  ('transkriptor', 'description', null, null, 'מנויים ותוכנה', 30),
  ('calendarbridge', 'description', null, null, 'מנויים ותוכנה', 30),
  ('פייפרלס', 'description', null, null, 'מנויים ותוכנה', 30),
  ('וואנגוס', 'description', null, null, 'מנויים ותוכנה', 30),
  ('paypal *google', 'description', null, null, 'מנויים ותוכנה', 30),
  ('pyrogs', 'description', null, null, 'מנויים ותוכנה', 30),
  -- office & telecom
  ('hot mobile', 'description', null, null, 'משרד, תקשורת ואחזקה', 30),
  ('hot', 'merchant', null, null, 'משרד, תקשורת ואחזקה', 30),
  ('הוט מובייל', 'description', null, null, 'משרד, תקשורת ואחזקה', 30),
  ('פלאפון', 'description', null, null, 'משרד, תקשורת ואחזקה', 30),
  ('סלקום', 'description', null, null, 'משרד, תקשורת ואחזקה', 30),
  ('לי פון', 'description', null, null, 'משרד, תקשורת ואחזקה', 30),
  ('קצת אחרת למשרד', 'description', null, null, 'משרד, תקשורת ואחזקה', 30),
  -- bank interest & fees
  ('ריבית', 'description', null, null, 'ריבית ועמלות בנק', 30),
  ('עמלת', 'description', null, null, 'ריבית ועמלות בנק', 30),
  ('עמלה', 'description', null, null, 'ריבית ועמלות בנק', 30),
  ('דמי כרטיס', 'description', null, null, 'ריבית ועמלות בנק', 30),
  -- accountant
  ('עידית גולריז', 'description', null, null, 'רואת חשבון ושירותים מקצועיים', 30),
  -- travel & leisure (incl. fuel)
  ('ticketmaster', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('viagogo', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('arbitrip', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('מלון', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('budapest', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('paris', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('אוריינט', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('מקס טרוול', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('ישרוטל', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('citadines', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('duty free', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('פז חברת נפט', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('פז אפליקציית', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('סונול', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('דור אלון', 'description', null, null, 'נסיעות, טיסות ובילוי', 30),
  ('דלק ', 'description', null, null, 'נסיעות, טיסות ובילוי', 25),
  -- equipment
  ('ksp', 'description', null, null, 'ציוד ורכישות', 30),
  ('איקאה', 'description', null, null, 'ציוד ורכישות', 30),
  ('ikea', 'description', null, null, 'ציוד ורכישות', 30),
  ('emerch', 'description', null, null, 'ציוד ורכישות', 30),
  ('אלקטרו', 'description', null, null, 'ציוד ורכישות', 30),
  -- money-market fund (the purchase order Oren thought was stopped)
  ('הראל כס', 'description', 'bank', null, 'חיסכון/קרן כספית', 50),
  -- loans (bank debit, from January 2027)
  ('הלוואה', 'description', 'bank', '2027-01-01', 'הלוואות (החזר קרן)', 30),
  -- provider category fallbacks (MAX קטגוריה / Cal ענף)
  ('מסעדות', 'provider_category', null, null, 'מסעדות וכיבוד', 5),
  ('מזון מהיר', 'provider_category', null, null, 'מסעדות וכיבוד', 5),
  ('אופנה', 'provider_category', null, null, 'פרטי בכרטיס העסקי', 5),
  ('טיסות ותיירות', 'provider_category', null, null, 'נסיעות, טיסות ובילוי', 5),
  ('מלונאות', 'provider_category', null, null, 'נסיעות, טיסות ובילוי', 5),
  ('פנאי', 'provider_category', null, null, 'נסיעות, טיסות ובילוי', 5),
  ('דלק', 'provider_category', null, null, 'נסיעות, טיסות ובילוי', 5),
  ('אנרגיה', 'provider_category', null, null, 'נסיעות, טיסות ובילוי', 5),
  ('ביטוח', 'provider_category', null, null, 'ביטוחים (לבדיקת כפילויות)', 5),
  ('שירותי תקשורת', 'provider_category', null, null, 'משרד, תקשורת ואחזקה', 5)
) as v(pattern, field, source, from_date, category, priority)
join public.finance_categories c on c.name = v.category
on conflict do nothing;

-- ── settings row (the business account suffix + private cards are set by scripts/r68/apply-data.mjs, never in git) ──
insert into public.finance_sync_settings (singleton) values (true) on conflict (singleton) do nothing;

-- ── bhr_audit_row (Repair 68): + label branch for finance_category_rules; rest verbatim ──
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
