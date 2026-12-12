import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => console.log(JSON.stringify((await sql(s)).body, null, 0))
await q(`select f.id, f.created_at, f.graph_status, f.subject, f.message_id is not null has_msg, m.txn_date, m.description, m.amount, m.merchant_norm, c.attachment_names, c.sender, c.received_at from invoice_forwards f join finance_movements m on m.id=f.movement_id left join invoice_candidates c on c.movement_id=f.movement_id order by f.created_at`)
await q(`select max(finished_at), count(*) from paperless_expense_syncs where status='ok'`)
await q(`select id, doc_date, supplier, doc_number, amount_total, vat, removed_at, synced_at from paperless_expenses where supplier ilike '%hot%' or supplier ilike '%הוט%' order by doc_date`)
