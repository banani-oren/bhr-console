// Repair 83 §C — read-only: גיוס deals that are filled (candidate OR close date) but have NO final salary.
import { sql } from '../r76/lib.mjs'
const r = await sql(`select left(t.id::text, 8) id, t.client_name, t.position_name, t.custom_fields->>'position_number' pos,
    coalesce(nullif(trim(t.candidate_name),''), nullif(trim(t.custom_fields->>'candidate_name'),'')) cand, t.custom_fields->>'candidate_number' cnum,
    t.close_date::text close, t.work_start_date::text ws, coalesce(t.salary::text, t.custom_fields->>'salary') expected, t.placement_status,
    exists (select 1 from billing_events e where e.transaction_id = t.id and e.status <> 'cancelled' and (coalesce(e.advance_applied,0) = 0 and e.description not like '%מקדמה%')) has_placement_event
  from transactions t left join service_types st on st.id = t.service_type_id
  where t.kind = 'service' and coalesce(st.name, t.service_type) = 'גיוס'
    and (coalesce(nullif(trim(t.candidate_name),''), nullif(trim(t.custom_fields->>'candidate_name'),''), nullif(trim(t.custom_fields->>'candidate_number'),'')) is not null or t.close_date is not null)
    and coalesce(nullif(t.custom_fields->>'final_salary',''), '0')::numeric <= 0
  order by t.close_date`)
if (r.status >= 300) throw new Error(JSON.stringify(r.body))
for (const x of r.body) console.log(`${x.id} · משרה ${x.pos ?? '—'} · ${x.client_name} · ${x.position_name ?? '—'} · ${x.cand ?? 'ללא מועמד'} · סגירה ${x.close ?? '—'} · התחלה ${x.ws ?? '—'} · משוער ${x.expected ?? '—'} · ${x.has_placement_event ? 'יש אירועי השמה' : 'מקדמה בלבד / ללא אירועי השמה'}`)
console.log(`total: ${r.body.length}`)
