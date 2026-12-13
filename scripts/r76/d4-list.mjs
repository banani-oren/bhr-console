// Read-only (D4): every גיוס deal with no candidate (name or number) that has non-cancelled placement events.
import { sql } from '../r74/lib.mjs'
const q = `
with g as (
  select t.* from transactions t left join service_types st on st.id = t.service_type_id
  where (coalesce(st.name, t.service_type) ilike '%גיוס%')
    and coalesce(nullif(trim(t.candidate_name),''), nullif(trim(t.custom_fields->>'candidate_name'),''), nullif(trim(t.custom_fields->>'candidate_number'),'')) is null
)
select g.id, g.client_name, g.position_name, g.entry_date, g.work_start_date, g.close_date, g.placement_status, g.net_invoice_amount,
  json_agg(json_build_object('i',e.event_index,'desc',e.description,'amt',e.amount,'st',e.status,'adv',e.advance_applied,'inv',e.invoice_number,'rcpt',e.receipt_number,'bd',e.billing_date,'pl',e.paperless_issue_status) order by e.event_index) ev
from g join billing_events e on e.transaction_id = g.id
group by g.id, g.client_name, g.position_name, g.entry_date, g.work_start_date, g.close_date, g.placement_status, g.net_invoice_amount
having bool_or(e.status <> 'cancelled' and coalesce(e.advance_applied,0) = 0)
order by g.entry_date`
const r = await sql(q)
if (!Array.isArray(r.body)) { console.log(r); process.exit() }
console.log(r.body.length, 'deals')
for (const d of r.body) { console.log(`\n${d.id} | ${d.client_name} | ${d.position_name} | open ${d.entry_date} start ${d.work_start_date} close ${d.close_date} | ${d.placement_status} | net ${d.net_invoice_amount}`); for (const e of d.ev) console.log('   ', JSON.stringify(e)) }
