-- Repair 85b (Oren approved 21/12/2026): team_members was readable WITHOUT login (policy "Anon can read team_members", qual true,
-- plus full table grants to anon) — names, e-mails, bonus_model, portal_token. No page, edge function, SQL function or view reads
-- it logged-out (checked: src, supabase/functions, pg_proc, pg_depend). Logged-in active staff keep the existing policy
-- "Authenticated full access to team_members" (bhr_is_active_user()).
drop policy if exists "Anon can read team_members" on public.team_members;
revoke all on table public.team_members from anon;
