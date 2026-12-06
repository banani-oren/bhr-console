-- Repair 54 (prompt "Repair 39 — Employee Offboarding", approved by Oren 2026-12-06)
-- Leaving employees are DEACTIVATED, never deleted (D1). Hard delete only for a user with zero records (D2).
-- Apply with the UTF-8-safe Node runner (scripts/r54/apply.mjs) — Hebrew literals below.

begin;

-- ---------------------------------------------------------------------------
-- A.1 profiles.status vocabulary: 'active' | 'inactive'
-- Live before this migration (2026-12-06): 6 rows, all 'פעיל' (= active; column default was 'פעיל').
-- ---------------------------------------------------------------------------
update public.profiles set status = 'active' where status is null or status = 'פעיל';
do $$
begin
  if exists (select 1 from public.profiles where status not in ('active', 'inactive')) then
    raise exception 'R54: unexpected profiles.status values — stop and report';
  end if;
end $$;
alter table public.profiles alter column status set default 'active';
alter table public.profiles alter column status set not null;
alter table public.profiles add constraint profiles_status_check check (status in ('active', 'inactive'));
alter table public.profiles add column deactivated_at timestamptz;
alter table public.profiles add column deactivated_by uuid references public.profiles(id) on delete set null;

-- ---------------------------------------------------------------------------
-- A.2 RLS gate: the role / name helpers answer only for an ACTIVE profile
-- ---------------------------------------------------------------------------
create or replace function public.current_user_role()
 returns text language sql stable security definer set search_path to 'public'
as $$ select role from public.profiles where id = auth.uid() and status = 'active' $$;

create or replace function public.current_user_full_name()
 returns text language sql stable security definer set search_path to 'public'
as $$ select full_name from public.profiles where id = auth.uid() and status = 'active' $$;

create or replace function public.bhr_is_active_user()
 returns boolean language sql stable security definer set search_path to 'public'
as $$ select exists (select 1 from public.profiles where id = auth.uid() and status = 'active') $$;
revoke all on function public.bhr_is_active_user() from public, anon, authenticated, service_role;
grant execute on function public.bhr_is_active_user() to authenticated, service_role;

-- Own-row policies that did not go through the helpers ------------------------
-- attendance_log
drop policy attendance_insert_own on public.attendance_log;
create policy attendance_insert_own on public.attendance_log for insert to authenticated
  with check ((profile_id = auth.uid()) and public.bhr_is_active_user()
    and ((public.current_user_role() = 'admin')
      or (public.bhr_attendance_month_open(auth.uid(), work_date) and (logged_at <= (now() + '00:05:00'::interval)))));
drop policy attendance_select on public.attendance_log;
create policy attendance_select on public.attendance_log for select to authenticated
  using (((profile_id = auth.uid()) and public.bhr_is_active_user())
    or (public.current_user_role() = any (array['admin', 'administration'])));

-- attendance_absences / attendance_month_approvals (Repair 52) — own SELECT
drop policy absences_select on public.attendance_absences;
create policy absences_select on public.attendance_absences for select to authenticated
  using (((profile_id = auth.uid()) and public.bhr_is_active_user())
    or (public.current_user_role() = any (array['admin', 'administration'])));
drop policy month_approvals_select on public.attendance_month_approvals;
create policy month_approvals_select on public.attendance_month_approvals for select to authenticated
  using (((profile_id = auth.uid()) and public.bhr_is_active_user())
    or (public.current_user_role() = any (array['admin', 'administration'])));

-- attendance_edit_requests (role checks read profiles directly → now through the helper)
drop policy edit_request_admin_update on public.attendance_edit_requests;
create policy edit_request_admin_update on public.attendance_edit_requests for update
  using (public.current_user_role() = 'admin');
drop policy edit_request_insert_own on public.attendance_edit_requests;
create policy edit_request_insert_own on public.attendance_edit_requests for insert
  with check ((profile_id = auth.uid()) and public.bhr_is_active_user());
drop policy edit_request_select on public.attendance_edit_requests;
create policy edit_request_select on public.attendance_edit_requests for select
  using (((profile_id = auth.uid()) and public.bhr_is_active_user())
    or (public.current_user_role() = any (array['admin', 'administration'])));

-- billing_events (role checks read profiles directly → helper)
drop policy admin_billing_events_all on public.billing_events;
create policy admin_billing_events_all on public.billing_events for all
  using (public.current_user_role() = 'admin');
drop policy administration_billing_events_all on public.billing_events;
create policy administration_billing_events_all on public.billing_events for all
  using (public.current_user_role() = 'administration');

-- client_time_log_permissions — own SELECT
drop policy ctlp_self_read on public.client_time_log_permissions;
create policy ctlp_self_read on public.client_time_log_permissions for select to authenticated
  using (((profile_id = auth.uid()) and public.bhr_is_active_user())
    or (public.current_user_role() = any (array['admin', 'administration'])));

-- hours_log — own ALL
drop policy hours_self_access on public.hours_log;
create policy hours_self_access on public.hours_log for all to authenticated
  using (((profile_id = auth.uid()) and public.bhr_is_active_user()) or (public.current_user_role() = 'admin'))
  with check (((profile_id = auth.uid()) and public.bhr_is_active_user()) or (public.current_user_role() = 'admin'));

-- il_non_working_days / service_types / suppliers — SELECT true → active users only
drop policy il_non_working_days_read on public.il_non_working_days;
create policy il_non_working_days_read on public.il_non_working_days for select to authenticated
  using (public.bhr_is_active_user());
drop policy service_types_auth_read on public.service_types;
create policy service_types_auth_read on public.service_types for select to authenticated
  using (public.bhr_is_active_user());
drop policy suppliers_select on public.suppliers;
create policy suppliers_select on public.suppliers for select to authenticated
  using (public.bhr_is_active_user());
drop policy suppliers_insert on public.suppliers;
create policy suppliers_insert on public.suppliers for insert to authenticated
  with check (public.current_user_role() = 'admin');
drop policy suppliers_update on public.suppliers;
create policy suppliers_update on public.suppliers for update to authenticated
  using (public.current_user_role() = 'admin');
drop policy suppliers_delete on public.suppliers;
create policy suppliers_delete on public.suppliers for delete to authenticated
  using (public.current_user_role() = 'admin');

-- team_members — "Authenticated full access" (ALL, true) → active users only (anon SELECT unchanged)
drop policy "Authenticated full access to team_members" on public.team_members;
create policy "Authenticated full access to team_members" on public.team_members for all to authenticated
  using (public.bhr_is_active_user()) with check (public.bhr_is_active_user());

-- profiles — self SELECT unchanged (the app must read its own status); self UPDATE only while active
drop policy profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles for update to authenticated
  using (((id = auth.uid()) and public.bhr_is_active_user()) or (public.current_user_role() = 'admin'))
  with check (((id = auth.uid()) and public.bhr_is_active_user()) or (public.current_user_role() = 'admin'));

-- Guard: role is changed only by an active admin (or the service role); status / deactivated_* ONLY by the
-- service role (= the set-user-active edge function, which also bans + revokes sessions). Before this a user
-- could PATCH her own role through profiles_self_update (no WITH CHECK, no trigger).
create or replace function public.bhr_guard_profile_columns()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if auth.uid() is null then return new; end if;  -- service role / migrations
  if new.status is distinct from old.status
     or new.deactivated_at is distinct from old.deactivated_at
     or new.deactivated_by is distinct from old.deactivated_by then
    raise exception 'שינוי סטטוס משתמש מתבצע רק דרך השבתה / הפעלה מחדש' using errcode = '42501';
  end if;
  if new.role is distinct from old.role and public.current_user_role() is distinct from 'admin' then
    raise exception 'רק מנהל יכול לשנות תפקיד' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.bhr_guard_profile_columns() from public, anon, authenticated, service_role;
create trigger trg_profiles_guard_columns before update on public.profiles
  for each row execute function public.bhr_guard_profile_columns();

-- Defense in depth: an INACTIVE user's JWT (still valid up to ~1h) can write nothing, including through
-- SECURITY DEFINER RPCs (save_transaction_with_events, approve_attendance_month, …). Statement-level.
create or replace function public.bhr_block_inactive_writer()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if auth.uid() is not null
     and exists (select 1 from public.profiles where id = auth.uid() and status = 'inactive') then
    raise exception 'החשבון הושבת. לפרטים פנה למנהל המערכת.' using errcode = '42501';
  end if;
  return null;
end $$;
revoke all on function public.bhr_block_inactive_writer() from public, anon, authenticated, service_role;
do $$
declare t text;
begin
  foreach t in array array['transactions','billing_events','hours_log','attendance_log','attendance_edit_requests',
    'attendance_absences','attendance_month_approvals','clients','client_time_log_permissions','billing_reports',
    'suppliers','service_types','team_members','profiles'] loop
    execute format('create trigger trg_%s_block_inactive before insert or update or delete on public.%I
      for each statement execute function public.bhr_block_inactive_writer()', t, t);
  end loop;
end $$;

-- my_time_log_clients read auth.uid() only → active only
create or replace function public.my_time_log_clients()
 returns table(id uuid, name text, company_id text) language sql stable security definer set search_path to 'public'
as $$
  select c.id, c.name, c.company_id
  from public.client_time_log_permissions p
  join public.clients c on c.id = p.client_id
  where p.profile_id = auth.uid() and c.time_log_enabled and public.bhr_is_active_user()
  order by c.name;
$$;

-- ---------------------------------------------------------------------------
-- A.3 FK safety: no ON DELETE CASCADE deletes the history of a user
-- ---------------------------------------------------------------------------
alter table public.attendance_log drop constraint attendance_log_profile_id_fkey,
  add constraint attendance_log_profile_id_fkey foreign key (profile_id) references public.profiles(id) on delete restrict;
alter table public.attendance_edit_requests drop constraint attendance_edit_requests_profile_id_fkey,
  add constraint attendance_edit_requests_profile_id_fkey foreign key (profile_id) references public.profiles(id) on delete restrict;
alter table public.attendance_absences drop constraint attendance_absences_profile_id_fkey,
  add constraint attendance_absences_profile_id_fkey foreign key (profile_id) references public.profiles(id) on delete restrict;
alter table public.attendance_month_approvals drop constraint attendance_month_approvals_profile_id_fkey,
  add constraint attendance_month_approvals_profile_id_fkey foreign key (profile_id) references public.profiles(id) on delete restrict;
-- hours_log.profile_id is NO ACTION (blocks a delete already) — unchanged.
-- client_time_log_permissions + ms_mail_connections stay CASCADE: permissions / a credential, not records.

-- ---------------------------------------------------------------------------
-- list_profiles_for_attendance: + status, active first (filters label inactive "(לא פעיל)")
-- ---------------------------------------------------------------------------
drop function public.list_profiles_for_attendance();
create function public.list_profiles_for_attendance()
 returns table(id uuid, full_name text, role text, status text)
 language sql stable security definer set search_path to 'public'
as $$
  select p.id, p.full_name, p.role, p.status
  from public.profiles p
  where public.current_user_role() in ('admin', 'administration')
  order by (p.status <> 'active'), p.full_name
$$;
revoke all on function public.list_profiles_for_attendance() from public, anon;
grant execute on function public.list_profiles_for_attendance() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- A.4 / A.5 offboarding RPCs
-- ---------------------------------------------------------------------------
-- Same matching as normalizeLead() in src/lib/bonus.ts: trim, collapse whitespace, lowercase.
create or replace function public.bhr_norm_lead(p text)
 returns text language sql immutable
as $$ select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g')) $$;

-- Deals the user leads that are not fully settled: no close_date (and not fallen), or any non-cancelled
-- billing event that is not paid. Internal (no EXECUTE for API roles).
create or replace function public.bhr_open_deals_of(p_user uuid)
 returns table(id uuid, client_name text, position_name text, candidate_name text, close_date date,
               is_open_placement boolean, unpaid_amount numeric)
 language sql stable security definer set search_path to 'public'
as $$
  with me as (select public.bhr_norm_lead(full_name) k from public.profiles where id = p_user),
  ev as (
    select transaction_id,
           count(*) filter (where status not in ('cancelled', 'paid')) as unpaid_n,
           coalesce(sum(amount) filter (where status not in ('cancelled', 'paid')), 0) as unpaid
    from public.billing_events group by transaction_id)
  select t.id, t.client_name, t.position_name, t.candidate_name, t.close_date,
         (t.close_date is null), coalesce(ev.unpaid, 0)
  from public.transactions t
  join me on me.k <> '' and public.bhr_norm_lead(t.service_lead) = me.k
  left join ev on ev.transaction_id = t.id
  where (t.close_date is null and t.placement_status <> 'not_completed')
     or coalesce(ev.unpaid_n, 0) > 0
$$;
revoke all on function public.bhr_open_deals_of(uuid) from public, anon, authenticated, service_role;

-- Every record that ties a user to history (D2: delete only when all are 0).
create or replace function public.bhr_user_record_counts(p_user uuid)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  with me as (select public.bhr_norm_lead(full_name) k from public.profiles where id = p_user)
  select jsonb_build_object(
    'attendance_log',            (select count(*) from public.attendance_log where profile_id = p_user),
    'attendance_edit_requests',  (select count(*) from public.attendance_edit_requests where profile_id = p_user or reviewed_by = p_user),
    'attendance_absences',       (select count(*) from public.attendance_absences where profile_id = p_user or created_by = p_user or updated_by = p_user),
    'attendance_month_approvals',(select count(*) from public.attendance_month_approvals where profile_id = p_user or requested_by = p_user),
    'hours_log',                 (select count(*) from public.hours_log where profile_id = p_user),
    'transactions_service_lead', (select count(*) from public.transactions t, me where me.k <> '' and public.bhr_norm_lead(t.service_lead) = me.k),
    'transactions_created_by',   (select count(*) from public.transactions where created_by = p_user),
    'transactions_approved_by',  (select count(*) from public.transactions where approved_by = p_user),
    'billing_reports_issued_by', (select count(*) from public.billing_reports where issued_by = p_user),
    'billing_event_emails_sent_by', (select count(*) from public.billing_event_emails where sent_by = p_user),
    'audit_log_actor',           (select count(*) from public.audit_log where actor_id = p_user))
$$;
revoke all on function public.bhr_user_record_counts(uuid) from public, anon, authenticated, service_role;

create or replace function public.bhr_is_admin_or_service()
 returns boolean language sql stable security definer set search_path to 'public'
as $$ select public.current_user_role() = 'admin' or coalesce(auth.role(), '') = 'service_role' $$;
revoke all on function public.bhr_is_admin_or_service() from public, anon, authenticated, service_role;

create or replace function public.user_offboarding_summary(p_user_id uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare v_counts jsonb; v_total bigint;
begin
  if not coalesce(public.bhr_is_admin_or_service(), false) then
    raise exception 'רק מנהל יכול לצפות בנתוני השבתה' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'המשתמש לא נמצא' using errcode = 'P0002';
  end if;
  v_counts := public.bhr_user_record_counts(p_user_id);
  select coalesce(sum(value::bigint), 0) into v_total from jsonb_each_text(v_counts);
  return jsonb_build_object(
    'open_deals', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'client_name', d.client_name, 'position_name', d.position_name,
        'candidate_name', d.candidate_name, 'close_date', d.close_date,
        'is_open_placement', d.is_open_placement, 'awaiting_collection', not d.is_open_placement,
        'unpaid_amount', d.unpaid_amount) order by d.is_open_placement desc, d.client_name)
      from public.bhr_open_deals_of(p_user_id) d), '[]'::jsonb),
    'unbilled_hours', (select jsonb_build_object('count', count(*), 'hours', coalesce(sum(hours), 0))
      from public.hours_log where profile_id = p_user_id and billed_transaction_id is null),
    'pending_edit_requests', (select count(*) from public.attendance_edit_requests
      where profile_id = p_user_id and status = 'pending'),
    'record_counts', v_counts,
    'total_records', v_total);
end $$;
revoke all on function public.user_offboarding_summary(uuid) from public, anon, authenticated, service_role;
grant execute on function public.user_offboarding_summary(uuid) to authenticated, service_role;

-- One call for the Users table: total linked records per user (מחק משתמש disabled when > 0).
create or replace function public.user_record_totals()
 returns table(user_id uuid, total_records bigint)
 language plpgsql stable security definer set search_path to 'public'
as $$
begin
  if not coalesce(public.bhr_is_admin_or_service(), false) then
    raise exception 'רק מנהל' using errcode = '42501';
  end if;
  return query
    select p.id, (select coalesce(sum(value::bigint), 0) from jsonb_each_text(public.bhr_user_record_counts(p.id)))::bigint
    from public.profiles p;
end $$;
revoke all on function public.user_record_totals() from public, anon, authenticated, service_role;
grant execute on function public.user_record_totals() to authenticated, service_role;

-- A.5 reassign: updates ONLY transactions.service_lead (audited by bhr_audit_transactions). No billing_events.
create or replace function public.reassign_open_deals(p_from_user uuid, p_to_user uuid, p_transaction_ids uuid[])
 returns integer language plpgsql security definer set search_path to 'public'
as $$
declare v_to_name text; v_n int;
begin
  if not coalesce(public.bhr_is_admin_or_service(), false) then
    raise exception 'רק מנהל יכול להעביר עסקאות' using errcode = '42501';
  end if;
  if p_from_user is null or p_to_user is null or p_from_user = p_to_user then
    raise exception 'יש לבחור מוביל אחר' using errcode = 'P0001';
  end if;
  select full_name into v_to_name from public.profiles where id = p_to_user and status = 'active';
  if v_to_name is null then
    raise exception 'המוביל החדש אינו משתמש פעיל' using errcode = 'P0001';
  end if;
  if p_transaction_ids is null or cardinality(p_transaction_ids) = 0 then
    raise exception 'לא נבחרו עסקאות' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(p_transaction_ids) x(id)
             where x.id not in (select d.id from public.bhr_open_deals_of(p_from_user) d)) then
    raise exception 'אחת העסקאות אינה עסקה פתוחה של העובד/ת' using errcode = 'P0001';
  end if;
  update public.transactions set service_lead = v_to_name
   where id = any (p_transaction_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.reassign_open_deals(uuid, uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.reassign_open_deals(uuid, uuid, uuid[]) to authenticated, service_role;

-- Session revocation for set-user-active (service role only): every session + refresh token of the user.
create or replace function public.bhr_revoke_user_sessions(p_user uuid)
 returns integer language plpgsql security definer set search_path to 'public', 'auth'
as $$
declare v_n int;
begin
  delete from auth.refresh_tokens where user_id = p_user::text;
  delete from auth.sessions where user_id = p_user;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.bhr_revoke_user_sessions(uuid) from public, anon, authenticated, service_role;
grant execute on function public.bhr_revoke_user_sessions(uuid) to service_role;

commit;
