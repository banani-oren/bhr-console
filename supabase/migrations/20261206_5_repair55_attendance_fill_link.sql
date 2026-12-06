-- Repair 55 (Oren, 2026-12-06) — a secure one-time link that lets an employee (active OR deactivated) fill in and
-- approve one month of her attendance on a public page (/fill/:token), without a console login.
--
-- * attendance_fill_links stores ONLY the SHA-256 (hex) of a 32-byte random token. The raw token is generated in the
--   admin's browser, shown to him once, and never reaches the database.
-- * Valid 7 days; at most one live link per profile + month (creating a new one revokes the previous one).
-- * RLS: admin only (SELECT / INSERT / UPDATE). anon, recruiter and מנהלה: nothing.
-- * Every public action goes through the attendance-fill Edge Function (service role) and one of the bhr_fill_link_*
--   functions below (service_role EXECUTE only), which re-validate the token and confine every write to that profile
--   and month, with the same rules as the console. Writes are audited as "{name} (קישור מילוי)".
-- Apply with a Node fetch to the Management API (UTF-8) — never through a shell variable (Hebrew literals).

-- ── 1. links ───────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.attendance_fill_links (
  id             uuid primary key default gen_random_uuid(),
  profile_id     uuid not null references public.profiles(id) on delete restrict,
  month          date not null check (extract(day from month) = 1),
  token_hash     text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  used_at        timestamptz,
  revoked_at     timestamptz,
  last_opened_at timestamptz,
  open_count     int not null default 0 check (open_count >= 0)
);
create unique index if not exists attendance_fill_links_one_live
  on public.attendance_fill_links (profile_id, month) where used_at is null and revoked_at is null;
create index if not exists attendance_fill_links_profile_month on public.attendance_fill_links (profile_id, month, created_at desc);

revoke all on table public.attendance_fill_links from anon;
revoke delete, truncate on table public.attendance_fill_links from authenticated;
alter table public.attendance_fill_links enable row level security;

drop policy if exists fill_links_admin_select on public.attendance_fill_links;
drop policy if exists fill_links_admin_insert on public.attendance_fill_links;
drop policy if exists fill_links_admin_update on public.attendance_fill_links;
create policy fill_links_admin_select on public.attendance_fill_links for select to authenticated
  using (public.current_user_role() = 'admin');
create policy fill_links_admin_insert on public.attendance_fill_links for insert to authenticated
  with check (public.current_user_role() = 'admin');
create policy fill_links_admin_update on public.attendance_fill_links for update to authenticated
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- Guard: the server stamps creation, expiry (+7 days) and the counters. A signed-in user (admin through RLS) may only
-- REVOKE a link (revoked_at null → now()); used_at / open_count / last_opened_at change only with no auth.uid()
-- (the service role inside the bhr_fill_link_* functions).
create or replace function public.bhr_fill_link_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.expires_at := now() + interval '7 days';
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.used_at := null; new.revoked_at := null; new.last_opened_at := null; new.open_count := 0;
    return new;
  end if;
  if auth.uid() is not null then
    if new.profile_id is distinct from old.profile_id or new.month is distinct from old.month
       or new.token_hash is distinct from old.token_hash or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at or new.expires_at is distinct from old.expires_at
       or new.used_at is distinct from old.used_at or new.open_count is distinct from old.open_count
       or new.last_opened_at is distinct from old.last_opened_at then
      raise exception 'ניתן רק לבטל קישור' using errcode = '42501';
    end if;
    if old.revoked_at is not null then
      new.revoked_at := old.revoked_at;          -- revoking twice keeps the first time
    elsif new.revoked_at is not null then
      new.revoked_at := now();
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.bhr_fill_link_guard() from public, anon, authenticated, service_role;
drop trigger if exists trg_attendance_fill_links_guard on public.attendance_fill_links;
create trigger trg_attendance_fill_links_guard before insert or update on public.attendance_fill_links
  for each row execute function public.bhr_fill_link_guard();

-- ── 2. rate limit (per token hash and per hashed IP, per minute) ────────────────────────────────────────────
create table if not exists public.attendance_fill_rate (
  bucket       text not null,
  window_start timestamptz not null,
  hits         int not null default 0,
  primary key (bucket, window_start)
);
revoke all on table public.attendance_fill_rate from anon, authenticated;
alter table public.attendance_fill_rate enable row level security;   -- no policies: service role only

-- Counts one call in every bucket; true when every bucket is still within its limit for the current minute.
create or replace function public.bhr_fill_rate_hit(p_buckets text[], p_limits int[])
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_win timestamptz := date_trunc('minute', now());
  v_ok  boolean := true;
  v_n   int;
  i     int;
begin
  delete from public.attendance_fill_rate where window_start < now() - interval '10 minutes';
  for i in 1 .. coalesce(array_length(p_buckets, 1), 0) loop
    insert into public.attendance_fill_rate as r (bucket, window_start, hits) values (p_buckets[i], v_win, 1)
    on conflict (bucket, window_start) do update set hits = r.hits + 1
    returning hits into v_n;
    if v_n > p_limits[i] then v_ok := false; end if;
  end loop;
  return v_ok;
end;
$$;
revoke all on function public.bhr_fill_rate_hit(text[], int[]) from public, anon, authenticated, service_role;
grant execute on function public.bhr_fill_rate_hit(text[], int[]) to service_role;

-- ── 3. admin: create a link (reuses request_attendance_approval — ended month, not approved) ─────────────────
create or replace function public.create_attendance_fill_link(p_profile_id uuid, p_month date, p_token_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_row   public.attendance_fill_links;
begin
  if public.current_user_role() is distinct from 'admin' then
    raise exception 'רק מנהל יכול ליצור קישור מילוי' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'קישור לא תקין' using errcode = 'P0001';
  end if;
  -- the same request as "שלח לעובד/ת לתיקון ואישור": refuses the current / future month and an approved month
  perform public.request_attendance_approval(p_profile_id, v_month);
  update public.attendance_fill_links set revoked_at = now()
   where profile_id = p_profile_id and month = v_month and used_at is null and revoked_at is null;
  insert into public.attendance_fill_links (profile_id, month, token_hash, created_by)
  values (p_profile_id, v_month, p_token_hash, auth.uid())
  returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'created_at', v_row.created_at, 'expires_at', v_row.expires_at);
end;
$$;
revoke all on function public.create_attendance_fill_link(uuid, date, text) from public, anon, authenticated, service_role;
grant execute on function public.create_attendance_fill_link(uuid, date, text) to authenticated;

-- ── 4. public side (service role only) ──────────────────────────────────────────────────────────────────────
-- Resolves a token hash. Raises 'FILL:invalid' | 'FILL:used' | 'FILL:revoked' | 'FILL:expired' | 'FILL:approved'
-- (the Edge Function maps them to Hebrew; an unknown hash is always 'FILL:invalid'). Locks the link row.
create or replace function public.bhr_fill_link_resolve(p_hash text)
returns public.attendance_fill_links language plpgsql security definer set search_path = public as $$
declare
  v public.attendance_fill_links;
  v_status text;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'FILL:invalid'; end if;
  select * into v from public.attendance_fill_links where token_hash = p_hash for update;
  if not found then raise exception 'FILL:invalid'; end if;
  if v.used_at is not null then raise exception 'FILL:used'; end if;
  if v.revoked_at is not null then raise exception 'FILL:revoked'; end if;
  if v.expires_at <= now() then raise exception 'FILL:expired'; end if;
  select status into v_status from public.attendance_month_approvals where profile_id = v.profile_id and month = v.month;
  if v_status is null then raise exception 'FILL:invalid'; end if;
  if v_status = 'approved' then raise exception 'FILL:approved'; end if;
  return v;
end;
$$;
revoke all on function public.bhr_fill_link_resolve(text) from public, anon, authenticated, service_role;

-- load: counts the open and returns who / which month (the Edge Function builds the model with the app's code).
create or replace function public.bhr_fill_link_open(p_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.attendance_fill_links;
  v_name text;
begin
  v := public.bhr_fill_link_resolve(p_hash);
  update public.attendance_fill_links set open_count = open_count + 1, last_opened_at = now() where id = v.id;
  select full_name into v_name from public.profiles where id = v.profile_id;
  return jsonb_build_object('profile_id', v.profile_id, 'month', to_char(v.month, 'YYYY-MM'), 'full_name', v_name,
                            'expires_at', v.expires_at);
end;
$$;
revoke all on function public.bhr_fill_link_open(text) from public, anon, authenticated, service_role;
grant execute on function public.bhr_fill_link_open(text) to service_role;

-- Same as open, without counting (the data reload after a save).
create or replace function public.bhr_fill_link_peek(p_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.attendance_fill_links;
  v_name text;
begin
  v := public.bhr_fill_link_resolve(p_hash);
  select full_name into v_name from public.profiles where id = v.profile_id;
  return jsonb_build_object('profile_id', v.profile_id, 'month', to_char(v.month, 'YYYY-MM'), 'full_name', v_name,
                            'expires_at', v.expires_at);
end;
$$;
revoke all on function public.bhr_fill_link_peek(text) from public, anon, authenticated, service_role;
grant execute on function public.bhr_fill_link_peek(text) to service_role;

-- One audit row for an attendance_log change made through a link (attendance_log has no audit trigger of its own).
create or replace function public.bhr_fill_audit_attendance(p_profile uuid, p_row uuid, p_date date, p_action text, p_changes jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select full_name into v_name from public.profiles where id = p_profile;
  insert into public.audit_log (actor_id, actor_name, table_name, row_id, parent_id, business_key, action, row_label, changes)
  values (null, nullif(current_setting('bhr.audit_actor_name', true), ''), 'attendance_log', p_row, p_profile,
          p_profile::text || ':' || p_date::text, p_action,
          coalesce(v_name, '') || ' · נוכחות · ' || to_char(p_date, 'DD/MM/YYYY'), coalesce(p_changes, '{}'::jsonb));
end;
$$;
revoke all on function public.bhr_fill_audit_attendance(uuid, uuid, date, text, jsonb) from public, anon, authenticated, service_role;

-- HH:MI in Asia/Jerusalem (audit values)
create or replace function public.bhr_hm_il(t timestamptz)
returns text language sql stable set search_path = public as $$ select to_char(t at time zone 'Asia/Jerusalem', 'HH24:MI') $$;
revoke all on function public.bhr_hm_il(timestamptz) from public, anon, authenticated, service_role;

-- save: ONE change on the employee's behalf, confined to the link's profile and month.
--   {op:'add_pair', date, in, out, note}          {op:'edit_pair', in_id, out_id|null, in, out|null, note}
--   {op:'delete_pair', in_id, out_id|null}        {op:'set_absence', date, kind, note}      {op:'clear_absence', date}
-- in / out are ISO instants. Same validations as the console: the day is inside the month and not after today,
-- the times are not in the future and on that day, check-out after check-in; absences only on a workday without
-- reports (the attendance_absences guard trigger), note ≤ 250.
create or replace function public.bhr_fill_link_write(p_hash text, p_op jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v       public.attendance_fill_links;
  v_name  text;
  v_first date;
  v_last  date;
  v_op    text := p_op ->> 'op';
  v_date  date;
  v_in    timestamptz;
  v_out   timestamptz;
  v_note  text := nullif(btrim(coalesce(p_op ->> 'note', '')), '');
  v_kind  text;
  r_in    public.attendance_log;
  r_out   public.attendance_log;
  v_id_in uuid;
  v_id_out uuid;
begin
  v := public.bhr_fill_link_resolve(p_hash);
  select full_name into v_name from public.profiles where id = v.profile_id;
  perform set_config('bhr.audit_actor_name', coalesce(v_name, '') || ' (קישור מילוי)', true);
  v_first := v.month;
  v_last  := (v.month + interval '1 month - 1 day')::date;
  if v_note is not null and char_length(v_note) > 250 then
    raise exception 'ההערה ארוכה מדי (עד 250 תווים)' using errcode = 'P0001';
  end if;

  if v_op in ('add_pair', 'edit_pair') then
    begin
      v_in  := (p_op ->> 'in')::timestamptz;
      v_out := nullif(p_op ->> 'out', '')::timestamptz;
    exception when others then
      raise exception 'שעה לא תקינה' using errcode = 'P0001';
    end;
    if v_in is null then raise exception 'יש להזין שעת כניסה' using errcode = 'P0001'; end if;
    if v_out is not null and v_out <= v_in then raise exception 'שעת היציאה חייבת להיות אחרי שעת הכניסה' using errcode = 'P0001'; end if;
    if v_in > now() or (v_out is not null and v_out > now()) then
      raise exception 'לא ניתן לדווח שעה עתידית' using errcode = 'P0001';
    end if;
  end if;

  if v_op = 'add_pair' then
    v_date := (p_op ->> 'date')::date;
    if v_date is null or v_date < v_first or v_date > v_last or v_date > public.bhr_today_il() then
      raise exception 'התאריך מחוץ לחודש הדוח' using errcode = 'P0001';
    end if;
    if v_out is null then raise exception 'יש להזין שעת יציאה' using errcode = 'P0001'; end if;
    if (v_in at time zone 'Asia/Jerusalem')::date <> v_date or (v_out at time zone 'Asia/Jerusalem')::date <> v_date then
      raise exception 'השעות חייבות להיות באותו יום' using errcode = 'P0001';
    end if;
    insert into public.attendance_log (profile_id, action, logged_at) values (v.profile_id, 'check_in', v_in) returning id into v_id_in;
    insert into public.attendance_log (profile_id, action, logged_at, notes) values (v.profile_id, 'check_out', v_out, v_note) returning id into v_id_out;
    perform public.bhr_fill_audit_attendance(v.profile_id, v_id_in, v_date, 'insert',
      jsonb_build_object('work_date', v_date, 'check_in', public.bhr_hm_il(v_in), 'check_out', public.bhr_hm_il(v_out), 'notes', v_note));

  elsif v_op = 'edit_pair' then
    select * into r_in from public.attendance_log
     where id = nullif(p_op ->> 'in_id', '')::uuid and profile_id = v.profile_id and action = 'check_in'
       and work_date between v_first and v_last;
    if not found then raise exception 'הדיווח לא נמצא' using errcode = 'P0001'; end if;
    if nullif(p_op ->> 'out_id', '') is not null then
      select * into r_out from public.attendance_log
       where id = (p_op ->> 'out_id')::uuid and profile_id = v.profile_id and action = 'check_out' and work_date = r_in.work_date;
      if not found then raise exception 'הדיווח לא נמצא' using errcode = 'P0001'; end if;
    end if;
    if (v_in at time zone 'Asia/Jerusalem')::date <> r_in.work_date
       or (v_out is not null and (v_out at time zone 'Asia/Jerusalem')::date <> r_in.work_date) then
      raise exception 'השעות חייבות להיות באותו יום' using errcode = 'P0001';
    end if;
    if r_out.id is not null and v_out is null then raise exception 'יש להזין שעת יציאה' using errcode = 'P0001'; end if;
    update public.attendance_log set logged_at = v_in where id = r_in.id;
    if r_out.id is not null then
      update public.attendance_log set logged_at = v_out, notes = v_note where id = r_out.id;
    elsif v_out is not null then
      insert into public.attendance_log (profile_id, action, logged_at, notes) values (v.profile_id, 'check_out', v_out, v_note);
    end if;
    perform public.bhr_fill_audit_attendance(v.profile_id, r_in.id, r_in.work_date, 'update',
      jsonb_build_object(
        'check_in', jsonb_build_object('old', public.bhr_hm_il(r_in.logged_at), 'new', public.bhr_hm_il(v_in)),
        'check_out', jsonb_build_object('old', case when r_out.id is not null then public.bhr_hm_il(r_out.logged_at) end,
                                        'new', case when v_out is not null then public.bhr_hm_il(v_out) end),
        'notes', jsonb_build_object('old', r_out.notes, 'new', v_note)));

  elsif v_op = 'delete_pair' then
    select * into r_in from public.attendance_log
     where id = nullif(p_op ->> 'in_id', '')::uuid and profile_id = v.profile_id and action = 'check_in'
       and work_date between v_first and v_last;
    if not found then raise exception 'הדיווח לא נמצא' using errcode = 'P0001'; end if;
    if nullif(p_op ->> 'out_id', '') is not null then
      select * into r_out from public.attendance_log
       where id = (p_op ->> 'out_id')::uuid and profile_id = v.profile_id and action = 'check_out' and work_date = r_in.work_date;
      if not found then raise exception 'הדיווח לא נמצא' using errcode = 'P0001'; end if;
    end if;
    delete from public.attendance_log where id = r_in.id or id = r_out.id;
    perform public.bhr_fill_audit_attendance(v.profile_id, r_in.id, r_in.work_date, 'delete',
      jsonb_build_object('work_date', r_in.work_date, 'check_in', public.bhr_hm_il(r_in.logged_at),
                         'check_out', case when r_out.id is not null then public.bhr_hm_il(r_out.logged_at) end, 'notes', r_out.notes));

  elsif v_op = 'set_absence' then
    v_date := (p_op ->> 'date')::date;
    v_kind := p_op ->> 'kind';
    if v_date is null or v_date < v_first or v_date > v_last or v_date > public.bhr_today_il() then
      raise exception 'התאריך מחוץ לחודש הדוח' using errcode = 'P0001';
    end if;
    if v_kind is null or v_kind not in ('vacation', 'sick', 'unexcused') then
      raise exception 'יש לבחור סוג היעדרות' using errcode = 'P0001';
    end if;
    insert into public.attendance_absences (profile_id, work_date, kind, note, created_by, updated_by)
    values (v.profile_id, v_date, v_kind, v_note, v.profile_id, v.profile_id)
    on conflict (profile_id, work_date) do update set kind = excluded.kind, note = excluded.note, updated_by = v.profile_id;

  elsif v_op = 'clear_absence' then
    v_date := (p_op ->> 'date')::date;
    if v_date is null or v_date < v_first or v_date > v_last then
      raise exception 'התאריך מחוץ לחודש הדוח' using errcode = 'P0001';
    end if;
    delete from public.attendance_absences where profile_id = v.profile_id and work_date = v_date;

  else
    raise exception 'פעולה לא מוכרת' using errcode = 'P0001';
  end if;

  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.bhr_fill_link_write(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.bhr_fill_link_write(text, jsonb) to service_role;

-- approve: the same completeness check as approve_attendance_month, then approved (+ snapshot) and the link is used.
create or replace function public.bhr_fill_link_approve(p_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v      public.attendance_fill_links;
  v_name text;
  v_chk  jsonb;
  v_msg  text := '';
  v_row  public.attendance_month_approvals;
begin
  v := public.bhr_fill_link_resolve(p_hash);
  select full_name into v_name from public.profiles where id = v.profile_id;
  perform set_config('bhr.audit_actor_name', coalesce(v_name, '') || ' (קישור מילוי)', true);
  select * into v_row from public.attendance_month_approvals where profile_id = v.profile_id and month = v.month for update;
  v_chk := public.bhr_attendance_month_check(v.profile_id, v.month);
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
  update public.attendance_month_approvals
     set status = 'approved', approved_at = now(),
         approved_snapshot = v_chk || jsonb_build_object('approved_by_name', v_name, 'via', 'fill_link', 'fill_link_id', v.id),
         changed_after_approval = false, changed_at = null, updated_at = now()
   where id = v_row.id
  returning * into v_row;
  update public.attendance_fill_links set used_at = now() where id = v.id;
  return jsonb_build_object('ok', true, 'approved_at', v_row.approved_at);
end;
$$;
revoke all on function public.bhr_fill_link_approve(text) from public, anon, authenticated, service_role;
grant execute on function public.bhr_fill_link_approve(text) to service_role;

-- ── 5. audit: attendance_log rows written through a link; actor name of a service-role write ───────────────
alter table public.audit_log drop constraint if exists audit_log_table_name_check;
alter table public.audit_log add constraint audit_log_table_name_check
  check (table_name in ('transactions', 'billing_events', 'clients', 'hours_log', 'attendance_absences',
                        'attendance_month_approvals', 'attendance_log'));

-- bhr_audit_row: verbatim (Repair 52) except the actor: with no auth.uid() (service role) it takes the name the
-- fill-link functions set for the transaction ("{name} (קישור מילוי)"); unset → NULL exactly as before.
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
