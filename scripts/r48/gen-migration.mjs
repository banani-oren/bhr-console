import { readFileSync, writeFileSync } from 'node:fs'
const src = readFileSync('supabase/migrations/20261128_repair40_placement_status.sql', 'utf8')
const m = src.match(/create or replace function public\.bhr_apply_placement_status[\s\S]*?\$fn\$;\n/)
let fn = m[0]
const old = `      if v_t.placement_status_date = p_date then
        return jsonb_build_object('noop', true, 'status', 'not_completed', 'date', p_date,
                                  'new_net', v_t.net_invoice_amount, 'original_net', v_t.placement_original_net,
                                  'kept', '[]'::jsonb, 'cancelled', '[]'::jsonb, 'warnings', '[]'::jsonb);
      end if;`
const neu = `      if v_t.placement_status_date = p_date then
        -- Repair 48: same status + date is a no-op ONLY when the net already equals the live events.
        -- A stale net (a surviving event was hand-deleted) is re-synced here, on the sanctioned path.
        select coalesce(sum(amount), 0) into v_new_net
          from public.billing_events where transaction_id = p_id and status <> 'cancelled';
        if v_new_net is not distinct from v_t.net_invoice_amount then
          return jsonb_build_object('noop', true, 'status', 'not_completed', 'date', p_date,
                                    'new_net', v_t.net_invoice_amount, 'original_net', v_t.placement_original_net,
                                    'kept', '[]'::jsonb, 'cancelled', '[]'::jsonb, 'warnings', '[]'::jsonb);
        end if;
        update public.transactions
           set net_invoice_amount = v_new_net,
               custom_fields = case when custom_fields ? 'net_invoice_amount'
                                    then jsonb_set(custom_fields, '{net_invoice_amount}', to_jsonb(v_new_net))
                                    else custom_fields end
         where id = p_id;
        return jsonb_build_object('noop', false, 'resynced', true, 'status', 'not_completed', 'date', p_date,
                                  'original_net', v_t.placement_original_net, 'old_net', v_t.net_invoice_amount, 'new_net', v_new_net,
                                  'kept', '[]'::jsonb, 'cancelled', '[]'::jsonb, 'warnings', '[]'::jsonb);
      end if;`
if (!fn.includes(old)) throw new Error('anchor missing')
fn = fn.replace(old, neu)
const head = `-- Repair 48 (2026-12-05): a fallen deal's net_invoice_amount always equals Σ of its non-cancelled events.
-- Apply ONLY with the UTF-8-safe runner (node fetch to the Management API).
--
-- 1. bhr_apply_placement_status: re-applying the same status+date re-syncs a STALE net instead of a blind no-op
--    (used once to fix the two real fallen deals; the rest of the function is unchanged from Repair 40).
-- 2. bhr_sync_fallen_net() + trigger on billing_events: any insert / delete / status-or-amount change of an event
--    of a not_completed deal re-syncs the deal's net in the same transaction. Skipped while
--    set_placement_status runs (bhr.placement_rpc = '1'), which computes the net itself. net_invoice_amount is not
--    a guarded column, so this does not touch trg_transactions_guard_placement.

-- 1. Apply step (Repair 40 body + stale-net resync) ----------------------------------------------
`
const trig = `
-- 2. Keep a fallen deal's net in sync with its events ----------------------------------------------
create or replace function public.bhr_sync_fallen_net()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_tid uuid := case when tg_op = 'DELETE' then old.transaction_id else new.transaction_id end;
  v_net numeric;
begin
  if coalesce(current_setting('bhr.placement_rpc', true), '') = '1' then
    return null;  -- set_placement_status computes the net itself
  end if;
  if not exists (select 1 from public.transactions where id = v_tid and placement_status = 'not_completed') then
    return null;
  end if;
  select coalesce(sum(amount), 0) into v_net
    from public.billing_events where transaction_id = v_tid and status <> 'cancelled';
  update public.transactions
     set net_invoice_amount = v_net,
         custom_fields = case when custom_fields ? 'net_invoice_amount'
                              then jsonb_set(custom_fields, '{net_invoice_amount}', to_jsonb(v_net))
                              else custom_fields end
   where id = v_tid and placement_status = 'not_completed'
     and (net_invoice_amount is distinct from v_net);
  return null;
end;
$fn$;
revoke all on function public.bhr_sync_fallen_net() from public, anon, authenticated, service_role;

drop trigger if exists trg_billing_events_sync_fallen_net on public.billing_events;
create trigger trg_billing_events_sync_fallen_net
  after insert or delete or update of status, amount on public.billing_events
  for each row execute function public.bhr_sync_fallen_net();
`
writeFileSync('supabase/migrations/20261205_2_repair48_fallen_net_sync.sql', head + fn + trig, 'utf8')
