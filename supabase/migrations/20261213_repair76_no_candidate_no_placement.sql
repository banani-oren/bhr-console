-- Repair 76 (Oren 2026-12-13): no candidate → no placement events.
-- A recruitment (גיוס) deal without a candidate (name OR number) has at most its ADVANCE event. Its remainder
-- (fee − advance) is "על העץ" until a candidate starts. The client (buildDealEvents) already enforces this on every
-- save path; this trigger is the DB-level guard so no path (dialog, edge function, regenerate helper, manual insert,
-- placement-status restore, script) can insert or re-activate a placement event for a deal with no candidate.
--
-- Advance event = advance_applied > 0 OR a description containing 'מקדמה' (real data: גרואו QA's advance was entered
-- by hand as "מקדמה" with advance_applied 0). Every other event of a גיוס deal is a placement event (30% / 70% /
-- 100% / any split / a manual event).
-- Blocked: INSERT of a non-cancelled placement event, and an UPDATE that makes an event an active placement event
-- (cancelled → active, or advance → placement). Updates of an already-active event (status flips, invoice numbers,
-- Paperless columns, payments) are never blocked — existing documents keep working.

create or replace function public.bhr_is_advance_event(p_description text, p_advance_applied numeric)
returns boolean
language sql
immutable
as $$
  select coalesce(p_advance_applied, 0) > 0 or coalesce(p_description, '') like '%מקדמה%'
$$;

create or replace function public.bhr_deal_has_candidate(p_candidate_name text, p_custom jsonb)
returns boolean
language sql
immutable
as $$
  select coalesce(nullif(trim(p_candidate_name), ''),
                  nullif(trim(p_custom->>'candidate_name'), ''),
                  nullif(trim(p_custom->>'candidate_number'), '')) is not null
$$;

create or replace function public.bhr_guard_no_candidate_placement()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_kind text;
  v_service text;
  v_has_candidate boolean;
begin
  if new.status = 'cancelled' then
    return new;
  end if;
  if public.bhr_is_advance_event(new.description, new.advance_applied) then
    return new;
  end if;
  -- an UPDATE of an event that was already an active placement event is not an activation
  if tg_op = 'UPDATE' and old.status <> 'cancelled'
     and not public.bhr_is_advance_event(old.description, old.advance_applied) then
    return new;
  end if;

  select t.kind, coalesce(st.name, t.service_type), public.bhr_deal_has_candidate(t.candidate_name, t.custom_fields)
    into v_kind, v_service, v_has_candidate
    from public.transactions t
    left join public.service_types st on st.id = t.service_type_id
   where t.id = new.transaction_id;

  if coalesce(v_kind, '') = 'service' and v_service = 'גיוס' and not coalesce(v_has_candidate, false) then
    raise exception 'placement_event_needs_candidate' using errcode = 'P0001',
      hint = 'אין מועמד בעסקה — לעסקת גיוס ללא מועמד יש רק אירוע מקדמה; היתרה על העץ עד האיוש';
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_billing_events_no_candidate_placement on public.billing_events;
create trigger trg_billing_events_no_candidate_placement
  before insert or update on public.billing_events
  for each row execute function public.bhr_guard_no_candidate_placement();
