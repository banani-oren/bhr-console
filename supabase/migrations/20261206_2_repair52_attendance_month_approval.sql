-- Repair 52 (Oren, 2026-12-06) — monthly attendance report per employee: absence types, employee approval,
-- and the edit window that REPLACES Repair 32's D5 (current month only) for recruiter AND administration employees.
--
-- Edit window (one helper, bhr_attendance_month_open): an employee may insert / update / delete her own
-- attendance_log and attendance_absences rows for a date that is not in the future AND whose month is
--   * the current month, or
--   * a past month that has an approval row with status 'requested'
-- and NEVER a month whose approval row is 'approved'. Admin: everything, any month; an admin change inside an
-- approved month sets attendance_month_approvals.changed_after_approval.
-- Apply with a Node fetch to the Management API (UTF-8) — never through a shell variable (Hebrew literals).

-- ── 1. tables ──────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.attendance_month_approvals (
  id                     uuid primary key default gen_random_uuid(),
  profile_id             uuid not null references public.profiles(id) on delete cascade,
  month                  date not null check (extract(day from month) = 1),
  status                 text not null check (status in ('requested', 'approved')),
  requested_by           uuid references public.profiles(id) on delete set null,
  requested_at           timestamptz not null default now(),
  approved_at            timestamptz,
  approved_snapshot      jsonb,
  changed_after_approval boolean not null default false,
  changed_at             timestamptz,
  updated_at             timestamptz not null default now(),
  constraint attendance_month_approvals_unique unique (profile_id, month),
  constraint attendance_month_approvals_approved_at check ((status = 'approved') = (approved_at is not null))
);

create table if not exists public.attendance_absences (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  work_date  date not null,
  kind       text not null check (kind in ('vacation', 'sick', 'unexcused')),
  note       text check (note is null or char_length(note) <= 250),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint attendance_absences_unique unique (profile_id, work_date)
);

revoke all on table public.attendance_month_approvals from anon;
revoke all on table public.attendance_absences from anon;
alter table public.attendance_month_approvals enable row level security;
alter table public.attendance_absences enable row level security;

-- ── 2. helpers ─────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.bhr_today_il()
returns date language sql stable set search_path = public as $$
  select (now() at time zone 'Asia/Jerusalem')::date;
$$;
revoke all on function public.bhr_today_il() from public, anon, authenticated, service_role;
grant execute on function public.bhr_today_il() to authenticated, service_role;

-- THE edit window (replaces bhr_in_current_month_il in the attendance policies).
create or replace function public.bhr_attendance_month_open(p_profile uuid, d date)
returns boolean language sql stable security definer set search_path = public as $$
  select d is not null
     and p_profile is not null
     and d <= public.bhr_today_il()
     and not exists (
       select 1 from public.attendance_month_approvals a
       where a.profile_id = p_profile and a.month = date_trunc('month', d)::date and a.status = 'approved')
     and (
       date_trunc('month', d) = date_trunc('month', public.bhr_today_il())
       or exists (
         select 1 from public.attendance_month_approvals a
         where a.profile_id = p_profile and a.month = date_trunc('month', d)::date and a.status = 'requested')
     );
$$;
revoke all on function public.bhr_attendance_month_open(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.bhr_attendance_month_open(uuid, date) to authenticated, service_role;

-- One month, day by day, the way src/lib/attendanceMonth.ts counts it (dayPairs = FIFO pairing).
-- Range checked = the whole month for a past month, up to YESTERDAY for the current month, nothing for a future month.
-- Internal: called only by the SECURITY DEFINER RPCs below (no EXECUTE for clients).
create or replace function public.bhr_attendance_month_check(p_profile uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_first   date := date_trunc('month', p_month)::date;
  v_last    date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_cut     date := least((date_trunc('month', p_month) + interval '1 month - 1 day')::date, public.bhr_today_il() - 1);
  d         date;
  e         record;
  pending   timestamptz[];
  v_done    int;
  v_ms      double precision;
  v_hours   double precision := 0;
  v_kind    text;
  v_missing text[] := '{}';
  v_open    text[] := '{}';
  v_workdays int := 0;
  v_present_wd int := 0;
  v_present int := 0;
  v_vac int := 0; v_sick int := 0; v_unex int := 0;
begin
  d := v_first;
  while d <= v_last loop
    pending := '{}'; v_done := 0; v_ms := 0;
    for e in select action, logged_at from public.attendance_log
             where profile_id = p_profile and work_date = d order by logged_at loop
      if e.action = 'check_in' then
        pending := pending || e.logged_at;
      elsif e.action = 'check_out' and coalesce(array_length(pending, 1), 0) > 0 then
        v_ms := v_ms + extract(epoch from (e.logged_at - pending[1])) * 1000;
        pending := pending[2:];
        v_done := v_done + 1;
      end if;
    end loop;
    v_hours := v_hours + v_ms / 3600000.0;
    if v_done > 0 then v_present := v_present + 1; end if;
    if d <= v_cut then
      if coalesce(array_length(pending, 1), 0) > 0 then v_open := v_open || to_char(d, 'YYYY-MM-DD'); end if;
      if public.bhr_is_workday(d) then
        v_workdays := v_workdays + 1;
        select kind into v_kind from public.attendance_absences where profile_id = p_profile and work_date = d;
        if v_done > 0 then v_present_wd := v_present_wd + 1;
        elsif v_kind = 'vacation' then v_vac := v_vac + 1;
        elsif v_kind = 'sick' then v_sick := v_sick + 1;
        elsif v_kind = 'unexcused' then v_unex := v_unex + 1;
        else v_missing := v_missing || to_char(d, 'YYYY-MM-DD');
        end if;
        v_kind := null;
      end if;
    end if;
    d := d + 1;
  end loop;
  return jsonb_build_object(
    'month', to_char(v_first, 'YYYY-MM-DD'),
    'checked_until', case when v_cut >= v_first then to_char(v_cut, 'YYYY-MM-DD') end,
    'hours', round(v_hours::numeric, 2),
    'present_days', v_present,
    'present_workdays', v_present_wd,
    'workdays_to_date', v_workdays,
    'vacation', v_vac, 'sick', v_sick, 'unexcused', v_unex,
    'missing_dates', to_jsonb(v_missing),
    'open_pair_dates', to_jsonb(v_open));
end;
$$;
revoke all on function public.bhr_attendance_month_check(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.bhr_attendance_month_check(uuid, date) to service_role;

-- ── 3. absences: workday only, never on a day with attendance entries; stamps ───────────────────────────────
create or replace function public.bhr_attendance_absence_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.profile_id := old.profile_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  else
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now();
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.updated_at := now();
  if not public.bhr_is_workday(new.work_date) then
    raise exception 'ניתן לסמן היעדרות רק ביום עבודה (לא בשישי, בשבת או בחג)' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.attendance_log l where l.profile_id = new.profile_id and l.work_date = new.work_date) then
    raise exception 'ביום זה יש דיווח נוכחות — לא ניתן לסמן בו היעדרות' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.bhr_attendance_absence_guard() from public, anon, authenticated, service_role;
drop trigger if exists trg_attendance_absences_guard on public.attendance_absences;
create trigger trg_attendance_absences_guard before insert or update on public.attendance_absences
  for each row execute function public.bhr_attendance_absence_guard();

-- A report wins over an absence: entering attendance on a day marked as an absence removes the absence
-- (e.g. a check-in on a day that was marked חופש). The same RLS window already applied to the attendance row.
create or replace function public.bhr_attendance_log_clears_absence()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.attendance_absences a where a.profile_id = new.profile_id and a.work_date = new.work_date;
  return null;
end;
$$;
revoke all on function public.bhr_attendance_log_clears_absence() from public, anon, authenticated, service_role;
drop trigger if exists trg_attendance_log_clears_absence on public.attendance_log;
create trigger trg_attendance_log_clears_absence after insert or update of logged_at on public.attendance_log
  for each row execute function public.bhr_attendance_log_clears_absence();

-- ── 4. changed_after_approval: any change to an approved month (only admin can make one) flags it ──────────
create or replace function public.bhr_attendance_flag_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    update public.attendance_month_approvals set changed_after_approval = true, changed_at = now(), updated_at = now()
     where profile_id = old.profile_id and month = date_trunc('month', old.work_date)::date
       and status = 'approved' and not changed_after_approval;
  end if;
  if tg_op in ('UPDATE', 'INSERT') then
    update public.attendance_month_approvals set changed_after_approval = true, changed_at = now(), updated_at = now()
     where profile_id = new.profile_id and month = date_trunc('month', new.work_date)::date
       and status = 'approved' and not changed_after_approval;
  end if;
  return null;
end;
$$;
revoke all on function public.bhr_attendance_flag_changed() from public, anon, authenticated, service_role;
drop trigger if exists trg_attendance_log_flag_changed on public.attendance_log;
create trigger trg_attendance_log_flag_changed after insert or update or delete on public.attendance_log
  for each row execute function public.bhr_attendance_flag_changed();
drop trigger if exists trg_attendance_absences_flag_changed on public.attendance_absences;
create trigger trg_attendance_absences_flag_changed after insert or update or delete on public.attendance_absences
  for each row execute function public.bhr_attendance_flag_changed();

-- ── 5. RLS ─────────────────────────────────────────────────────────────────────────────────────────────────
-- attendance_log: replace the Repair 32 recruiter-only window policies (not stacked on top of them).
drop policy if exists attendance_recruiter_update on public.attendance_log;
drop policy if exists attendance_recruiter_delete on public.attendance_log;
drop policy if exists attendance_insert_own on public.attendance_log;
drop policy if exists attendance_employee_update on public.attendance_log;
drop policy if exists attendance_employee_delete on public.attendance_log;
drop policy if exists attendance_admin_insert on public.attendance_log;

create policy attendance_insert_own on public.attendance_log
  for insert to authenticated
  with check (
    profile_id = auth.uid()
    and (
      public.current_user_role() = 'admin'
      or (public.bhr_attendance_month_open(auth.uid(), work_date) and logged_at <= now() + interval '5 minutes')
    )
  );
create policy attendance_admin_insert on public.attendance_log
  for insert to authenticated
  with check (public.current_user_role() = 'admin');
create policy attendance_employee_update on public.attendance_log
  for update to authenticated
  using (profile_id = auth.uid() and public.current_user_role() in ('recruiter', 'administration')
         and public.bhr_attendance_month_open(auth.uid(), work_date))
  with check (profile_id = auth.uid() and public.current_user_role() in ('recruiter', 'administration')
              and public.bhr_attendance_month_open(auth.uid(), work_date) and logged_at <= now() + interval '5 minutes');
create policy attendance_employee_delete on public.attendance_log
  for delete to authenticated
  using (profile_id = auth.uid() and public.current_user_role() in ('recruiter', 'administration')
         and public.bhr_attendance_month_open(auth.uid(), work_date));
-- (attendance_select, attendance_admin_update, attendance_admin_delete are unchanged.)

drop policy if exists absences_select on public.attendance_absences;
drop policy if exists absences_admin_all on public.attendance_absences;
drop policy if exists absences_employee_insert on public.attendance_absences;
drop policy if exists absences_employee_update on public.attendance_absences;
drop policy if exists absences_employee_delete on public.attendance_absences;
create policy absences_select on public.attendance_absences for select to authenticated
  using (profile_id = auth.uid() or public.current_user_role() in ('admin', 'administration'));
create policy absences_admin_all on public.attendance_absences for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
create policy absences_employee_insert on public.attendance_absences for insert to authenticated
  with check (profile_id = auth.uid() and public.current_user_role() in ('recruiter', 'administration')
              and public.bhr_attendance_month_open(auth.uid(), work_date));
create policy absences_employee_update on public.attendance_absences for update to authenticated
  using (profile_id = auth.uid() and public.current_user_role() in ('recruiter', 'administration')
         and public.bhr_attendance_month_open(auth.uid(), work_date))
  with check (profile_id = auth.uid() and public.current_user_role() in ('recruiter', 'administration')
              and public.bhr_attendance_month_open(auth.uid(), work_date));
create policy absences_employee_delete on public.attendance_absences for delete to authenticated
  using (profile_id = auth.uid() and public.current_user_role() in ('recruiter', 'administration')
         and public.bhr_attendance_month_open(auth.uid(), work_date));

-- approvals: employees read their own; admin + administration read all; only admin writes directly
-- (employees approve through approve_attendance_month).
drop policy if exists month_approvals_select on public.attendance_month_approvals;
drop policy if exists month_approvals_admin_all on public.attendance_month_approvals;
create policy month_approvals_select on public.attendance_month_approvals for select to authenticated
  using (profile_id = auth.uid() or public.current_user_role() in ('admin', 'administration'));
create policy month_approvals_admin_all on public.attendance_month_approvals for all to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- ── 6. RPCs ────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.request_attendance_approval(p_profile_id uuid, p_month date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_row public.attendance_month_approvals;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'רק מנהל יכול לשלוח דוח נוכחות לאישור' using errcode = '42501';
  end if;
  if p_profile_id is null or not exists (select 1 from public.profiles where id = p_profile_id) then
    raise exception 'העובד/ת לא נמצא/ה' using errcode = 'P0001';
  end if;
  if v_month is null or v_month > date_trunc('month', public.bhr_today_il())::date then
    raise exception 'ניתן לשלוח לאישור רק חודש שעבר או את החודש הנוכחי' using errcode = 'P0001';
  end if;
  select * into v_row from public.attendance_month_approvals where profile_id = p_profile_id and month = v_month for update;
  if found and v_row.status = 'approved' then
    raise exception 'החודש כבר אושר — כדי לשנות יש לפתוח אותו מחדש לתיקון' using errcode = 'P0001';
  end if;
  insert into public.attendance_month_approvals (profile_id, month, status, requested_by, requested_at, updated_at)
  values (p_profile_id, v_month, 'requested', auth.uid(), now(), now())
  on conflict (profile_id, month) do update
    set requested_by = excluded.requested_by, requested_at = excluded.requested_at, updated_at = now()
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.approve_attendance_month(p_month date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_month date := date_trunc('month', p_month)::date;
  v_row   public.attendance_month_approvals;
  v_chk   jsonb;
  v_msg   text := '';
  v_name  text;
begin
  if v_uid is null then raise exception 'נדרשת התחברות' using errcode = '42501'; end if;
  if v_month is null or v_month > date_trunc('month', public.bhr_today_il())::date then
    raise exception 'לא ניתן לאשר חודש עתידי' using errcode = 'P0001';
  end if;
  select * into v_row from public.attendance_month_approvals where profile_id = v_uid and month = v_month for update;
  if not found then
    raise exception 'לא נשלחה בקשה לאשר את החודש הזה' using errcode = 'P0001';
  end if;
  if v_row.status = 'approved' then
    raise exception 'החודש כבר אושר' using errcode = 'P0001';
  end if;
  v_chk := public.bhr_attendance_month_check(v_uid, v_month);
  if jsonb_array_length(v_chk -> 'missing_dates') > 0 then
    v_msg := 'חסר דיווח בימים: ' || (
      select string_agg(to_char(x::date, 'DD/MM'), ', ' order by x) from jsonb_array_elements_text(v_chk -> 'missing_dates') x);
  end if;
  if jsonb_array_length(v_chk -> 'open_pair_dates') > 0 then
    v_msg := v_msg || case when v_msg = '' then '' else ' · ' end || 'כניסה ללא יציאה בימים: ' || (
      select string_agg(to_char(x::date, 'DD/MM'), ', ' order by x) from jsonb_array_elements_text(v_chk -> 'open_pair_dates') x);
  end if;
  if v_msg <> '' then
    raise exception 'לא ניתן לאשר את הדוח — %', v_msg using errcode = 'P0001';
  end if;
  select full_name into v_name from public.profiles where id = v_uid;
  update public.attendance_month_approvals
     set status = 'approved', approved_at = now(),
         approved_snapshot = v_chk || jsonb_build_object('approved_by_name', v_name),
         changed_after_approval = false, changed_at = null, updated_at = now()
   where id = v_row.id
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.reopen_attendance_month(p_profile_id uuid, p_month date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_row public.attendance_month_approvals;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'רק מנהל יכול לפתוח חודש מחדש' using errcode = '42501';
  end if;
  select * into v_row from public.attendance_month_approvals where profile_id = p_profile_id and month = v_month for update;
  if not found or v_row.status <> 'approved' then
    raise exception 'החודש לא אושר — אין מה לפתוח מחדש' using errcode = 'P0001';
  end if;
  -- Reopen = back to 'requested': the approval is cleared and the month is open to the employee again.
  update public.attendance_month_approvals
     set status = 'requested', approved_at = null, approved_snapshot = null,
         changed_after_approval = false, changed_at = null,
         requested_by = auth.uid(), requested_at = now(), updated_at = now()
   where id = v_row.id
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.request_attendance_approval(uuid, date) from public, anon, authenticated, service_role;
revoke all on function public.approve_attendance_month(date) from public, anon, authenticated, service_role;
revoke all on function public.reopen_attendance_month(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.request_attendance_approval(uuid, date) to authenticated, service_role;
grant execute on function public.approve_attendance_month(date) to authenticated, service_role;
grant execute on function public.reopen_attendance_month(uuid, date) to authenticated, service_role;

-- ── 7. audit: both new tables join the append-only audit log (request / approve / reopen / absences) ────────
alter table public.audit_log drop constraint if exists audit_log_table_name_check;
alter table public.audit_log add constraint audit_log_table_name_check
  check (table_name in ('transactions', 'billing_events', 'clients', 'hours_log', 'attendance_absences', 'attendance_month_approvals'));

create or replace function public.bhr_audit_row()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
    else
      v_parent := null;
      v_bkey   := v_row_id::text;
      v_label  := v_base ->> 'name';
    end if;

    v_actor := auth.uid();
    if v_actor is not null then
      select full_name into v_actor_name from public.profiles where id = v_actor;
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

drop trigger if exists trg_audit_attendance_absences on public.attendance_absences;
create trigger trg_audit_attendance_absences after insert or update or delete on public.attendance_absences
  for each row execute function public.bhr_audit_row();
drop trigger if exists trg_audit_attendance_month_approvals on public.attendance_month_approvals;
create trigger trg_audit_attendance_month_approvals after insert or update or delete on public.attendance_month_approvals
  for each row execute function public.bhr_audit_row();
