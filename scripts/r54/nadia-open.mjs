// READ-ONLY: Nadia's deals that are not fully settled (same rule as bhr_open_deals_of).
import { sql } from './lib.mjs'
const r = await sql(`with me as (select lower(regexp_replace(btrim(full_name), '\s+', ' ', 'g')) k from profiles where full_name like 'נדיה%'),
ev as (select transaction_id, count(*) filter (where status not in ('cancelled','paid')) n, coalesce(sum(amount) filter (where status not in ('cancelled','paid')),0) unpaid, count(*) total from billing_events group by 1)
select t.id, t.client_name, t.position_name, t.candidate_name, t.close_date, t.placement_status, coalesce(ev.n,0) unpaid_n, coalesce(ev.unpaid,0) unpaid, coalesce(ev.total,0) events
from transactions t join me on lower(regexp_replace(btrim(coalesce(t.service_lead,'')), '\s+', ' ', 'g')) = me.k left join ev on ev.transaction_id=t.id
order by (t.close_date is null) desc, coalesce(ev.n,0) desc, t.close_date desc`)
const rows = r.body
console.log('total deals led:', rows.length)
const open = rows.filter((d) => (d.close_date == null && d.placement_status !== 'not_completed') || d.unpaid_n > 0)
console.log('OPEN (not fully settled):', open.length)
for (const d of open) console.log(JSON.stringify(d))
