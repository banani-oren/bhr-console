-- Repair 72 — "התאמת הוצאות": Oren writes a note on a row (or for a supplier), the console interprets it (Claude → a closed
-- list of intents) and checks it back against its own sources (Paperless, bank + cards, mailbox, labels, aliases).
-- Applying a result is ONLY Oren's click ("אשר והחל"). Additive only. Nothing removed or renamed.

-- ── A. the notes (kept forever, editable, audited) ──
create table if not exists public.recon_notes (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid references public.finance_movements(id) on delete set null,
  supplier_key text check (supplier_key is null or length(supplier_key) between 1 and 200),
  scope text not null check (scope in ('row', 'supplier')),
  text text not null check (length(trim(text)) between 1 and 1000),
  status text not null default 'new' check (status in ('new', 'checking', 'confirmed', 'refuted', 'unclear', 'unknown', 'error', 'applied')),
  intent text check (intent is null or intent in ('covered_by_one_invoice', 'invoice_in_paperless_other_name', 'invoice_in_mail', 'private',
    'no_invoice_needed', 'paid_by_other_party', 'refund_or_reversal', 'unknown')),
  last_check_result jsonb,
  checked_at timestamptz,
  applied_at timestamptz,
  author uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (movement_id is not null or supplier_key is not null)
);
create index if not exists recon_notes_movement_idx on public.recon_notes (movement_id);
create index if not exists recon_notes_supplier_idx on public.recon_notes (supplier_key);
create or replace function public.bhr_recon_note_stamp() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  -- an edited text needs a new check
  if new.text is distinct from old.text and new.status <> 'applied' then
    new.status := 'new'; new.last_check_result := null; new.checked_at := null; new.intent := null;
  end if;
  return new;
end $$;
drop trigger if exists trg_recon_note_stamp on public.recon_notes;
create trigger trg_recon_note_stamp before update on public.recon_notes
  for each row execute function public.bhr_recon_note_stamp();

-- ── B1. every interpretation call (request / response, no secrets) — written by the edge fn ──
create table if not exists public.recon_note_checks (
  id uuid primary key default gen_random_uuid(),
  note_id uuid references public.recon_notes(id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid,
  model text,
  request jsonb,
  response jsonb,
  intent text,
  ok boolean not null default false,
  error text,
  duration_ms integer
);
create index if not exists recon_note_checks_note_idx on public.recon_note_checks (note_id, created_at desc);

-- ── B4. "אשר והחל": a movement covered by ONE tax invoice (many movements → one document) ──
create table if not exists public.movement_document_links (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid not null references public.finance_movements(id) on delete cascade,
  paperless_expense_id uuid not null references public.paperless_expenses(id) on delete cascade,
  note_id uuid references public.recon_notes(id) on delete set null,
  kind text not null default 'covered_series' check (kind in ('covered_series')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index if not exists movement_document_links_active_uq on public.movement_document_links (movement_id) where revoked_at is null;
create index if not exists movement_document_links_expense_idx on public.movement_document_links (paperless_expense_id);

-- … and the supplier rule: later payments of the same amount are linked to the same document while its balance lasts
create table if not exists public.recon_series_rules (
  id uuid primary key default gen_random_uuid(),
  supplier_key text not null check (length(supplier_key) between 1 and 200),
  merchant_norms text[] not null check (cardinality(merchant_norms) between 1 and 20),
  paperless_expense_id uuid not null references public.paperless_expenses(id) on delete cascade,
  payment_amount numeric(14,2) not null check (payment_amount > 0),
  note_id uuid references public.recon_notes(id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index if not exists recon_series_rules_active_uq on public.recon_series_rules (paperless_expense_id) where revoked_at is null;

-- ── RLS: admin only (the check log: admin SELECT, written by the service role) ──
alter table public.recon_notes enable row level security;
alter table public.recon_note_checks enable row level security;
alter table public.movement_document_links enable row level security;
alter table public.recon_series_rules enable row level security;
revoke all on public.recon_notes, public.recon_note_checks, public.movement_document_links, public.recon_series_rules from anon, authenticated;
grant select, insert, update, delete on public.recon_notes, public.movement_document_links, public.recon_series_rules to authenticated;
grant select on public.recon_note_checks to authenticated;

drop policy if exists recon_notes_admin on public.recon_notes;
create policy recon_notes_admin on public.recon_notes for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists recon_note_checks_admin on public.recon_note_checks;
create policy recon_note_checks_admin on public.recon_note_checks for select to authenticated
  using (public.current_user_role() = 'admin');
drop policy if exists movement_document_links_admin on public.movement_document_links;
create policy movement_document_links_admin on public.movement_document_links for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists recon_series_rules_admin on public.recon_series_rules;
create policy recon_series_rules_admin on public.recon_series_rules for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- ── audit (notes, links and rules are in יומן שינויים; the check log is a log itself) ──
alter table public.audit_log drop constraint if exists audit_log_table_name_check;
alter table public.audit_log add constraint audit_log_table_name_check check (table_name = any (array[
  'transactions', 'billing_events', 'clients', 'hours_log', 'attendance_absences', 'attendance_month_approvals', 'attendance_log',
  'cashflow_expenses', 'cashflow_bank_balances', 'cashflow_settings', 'cashflow_scenario_items', 'finance_categories', 'finance_category_rules',
  'expense_recon_decisions', 'expense_recon_months', 'supplier_aliases', 'recon_notes', 'movement_document_links', 'recon_series_rules']));
drop trigger if exists bhr_audit_recon_notes on public.recon_notes;
create trigger bhr_audit_recon_notes after insert or update or delete on public.recon_notes
  for each row execute function public.bhr_audit_row();
drop trigger if exists bhr_audit_movement_document_links on public.movement_document_links;
create trigger bhr_audit_movement_document_links after insert or update or delete on public.movement_document_links
  for each row execute function public.bhr_audit_row();
drop trigger if exists bhr_audit_recon_series_rules on public.recon_series_rules;
create trigger bhr_audit_recon_series_rules after insert or update or delete on public.recon_series_rules
  for each row execute function public.bhr_audit_row();

-- ── bhr_audit_row (Repair 72): + label branches for recon_notes / movement_document_links / recon_series_rules; rest verbatim ──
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
    elsif TG_TABLE_NAME = 'recon_notes' then
      -- Repair 72
      v_parent := nullif(v_base ->> 'movement_id', '')::uuid;
      v_bkey   := v_row_id::text;
      v_label  := 'התאמת הוצאות · הערה' || case when v_base ->> 'scope' = 'supplier' then ' (לכל הספק ' || coalesce(v_base ->> 'supplier_key', '') || ')' else '' end
        || ' · ' || left(coalesce(v_base ->> 'text', ''), 80) || coalesce(' · ' || (select description || ' · ' || to_char(txn_date, 'DD/MM/YYYY') || ' · ₪' || amount::text from public.finance_movements where id = nullif(v_base ->> 'movement_id', '')::uuid), '');
    elsif TG_TABLE_NAME = 'movement_document_links' then
      -- Repair 72
      v_parent := nullif(v_base ->> 'movement_id', '')::uuid;
      v_bkey   := v_row_id::text;
      v_label  := 'התאמת הוצאות · מכוסה בחשבונית מרוכזת ' || coalesce((select coalesce(doc_number, '') || ' ' || supplier from public.paperless_expenses where id = nullif(v_base ->> 'paperless_expense_id', '')::uuid), '')
        || case when v_base ->> 'revoked_at' is not null then ' (בוטל)' else '' end || coalesce(' · ' || (select description || ' · ' || to_char(txn_date, 'DD/MM/YYYY') || ' · ₪' || amount::text from public.finance_movements where id = nullif(v_base ->> 'movement_id', '')::uuid), '');
    elsif TG_TABLE_NAME = 'recon_series_rules' then
      -- Repair 72
      v_parent := nullif(v_base ->> 'paperless_expense_id', '')::uuid;
      v_bkey   := v_row_id::text;
      v_label  := 'התאמת הוצאות · כלל סדרת תשלומים · ' || coalesce(v_base ->> 'supplier_key', '') || ' ↔ ' || coalesce((select coalesce(doc_number, '') || ' ' || supplier from public.paperless_expenses where id = nullif(v_base ->> 'paperless_expense_id', '')::uuid), '')
        || case when v_base ->> 'revoked_at' is not null then ' (בוטל)' else '' end;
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
