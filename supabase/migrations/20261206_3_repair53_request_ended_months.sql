-- Repair 53 (Oren, 2026-12-06): an attendance approval request only for a month that has ENDED.
-- Reason (found by Repair 52): approving the current month locks the rest of it for the employee (check-in included)
-- until admin reopens it. The UI disables the button for the current and future months; this is the server check.
-- Only the month condition + its Hebrew message change; everything else is the live definition verbatim.
-- Existing rows are not touched (on 2026-12-06 attendance_month_approvals held 0 rows).
create or replace function public.request_attendance_approval(p_profile_id uuid, p_month date)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
  if v_month is null or v_month >= date_trunc('month', public.bhr_today_il())::date then
    raise exception 'ניתן לשלוח לאישור רק חודש שהסתיים' using errcode = 'P0001';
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
$function$;

revoke all on function public.request_attendance_approval(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.request_attendance_approval(uuid, date) to authenticated, service_role;
