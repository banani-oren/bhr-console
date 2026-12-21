-- Repair 85b (Oren 21/12/2026): a login is created only by an admin's invite.
-- Before: handle_new_user took the role from the sign-up metadata (raw_user_meta_data->>'role'),
-- which the person signing up controls — with public sign-up open, anyone could have asked for 'admin'.
-- Now: the trigger never trusts metadata for the role or the status. Every new auth user gets the
-- least role and status 'inactive'; invite-user (admin-only) then upserts the role it was given and
-- status 'active'. Public sign-up is also disabled in the Auth settings (Management API, same day).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  insert into public.profiles (id, full_name, email, role, password_set, status)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), new.email),
    new.email,
    'recruiter',
    false,
    'inactive'
  )
  on conflict (id) do nothing;
  return new;
end;
$function$;
