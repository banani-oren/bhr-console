// Repair 59 — read-only: real events cancelled by a fall although protected, and protected events on fallen deals.
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(`select t.client_name, t.placement_status, t.placement_status_date, e.event_index, e.amount, e.status, e.cancelled_reason,
  e.invoice_number, e.receipt_number, e.paperless_issue_status, e.paperless_receipt_status
  from billing_events e join transactions t on t.id=e.transaction_id
  where t.client_name not like '[TEST-%' and (
    (e.cancelled_reason='placement_not_completed' and (coalesce(e.paperless_issue_status,'') in ('issuing','unknown','issued') or coalesce(e.paperless_receipt_status,'') in ('issuing','unknown','issued')
       or coalesce(btrim(e.invoice_number),'')<>'' or coalesce(btrim(e.receipt_number),'')<>''))
    or coalesce(e.paperless_issue_status,'') in ('issuing','unknown') or coalesce(e.paperless_receipt_status,'') in ('issuing','unknown'))`)
console.log(JSON.stringify(r.body, null, 1))
const f = await sql(`select count(*) fallen from transactions where placement_status='not_completed' and client_name not like '[TEST-%'`)
console.log(JSON.stringify(f.body))
