// Read-only: גיוס deals with NO candidate (name/number) — all of them, to see what the predicate change touches.
import { sql } from '../r74/lib.mjs'
const r = await sql(`
select t.id, t.client_name, t.position_name, t.entry_date, t.work_start_date, t.close_date, t.placement_status, t.net_invoice_amount, t.approved_at is not null appr,
 (select json_agg(json_build_object('d',e.description,'a',e.amount,'s',e.status,'adv',e.advance_applied) order by e.event_index) from billing_events e where e.transaction_id=t.id) ev
from transactions t left join service_types st on st.id=t.service_type_id
where coalesce(st.name,t.service_type) ilike '%גיוס%'
 and coalesce(nullif(trim(t.candidate_name),''), nullif(trim(t.custom_fields->>'candidate_name'),''), nullif(trim(t.custom_fields->>'candidate_number'),'')) is null
order by t.entry_date`)
for (const d of r.body) console.log(d.id.slice(0,8), d.client_name, '|', d.position_name, '| start', d.work_start_date, 'close', d.close_date, d.placement_status, 'net', d.net_invoice_amount, JSON.stringify(d.ev))
// candidate number but no name?
const r2 = await sql(`select count(*) from transactions t left join service_types st on st.id=t.service_type_id where coalesce(st.name,t.service_type) ilike '%גיוס%' and nullif(trim(coalesce(t.candidate_name,'')),'') is null and nullif(trim(t.custom_fields->>'candidate_number'),'') is not null`)
console.log('number-only', r2.body)
const r3 = await sql(`select distinct coalesce(st.name,t.service_type) n from transactions t left join service_types st on st.id=t.service_type_id`)
console.log(r3.body)
