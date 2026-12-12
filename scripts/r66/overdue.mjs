// read-only: every billed-unpaid event + every deal of the דיבור מדיה client
import { svc } from './lib.mjs'
const { data: ev } = await svc.from('billing_events').select('id,transaction_id,amount,status,description,invoice_number,due_date,billing_date,advance_applied').in('status', ['billed','to_bill','pending'])
const { data: tx } = await svc.from('transactions').select('id,client_name,client_id,position_name,net_invoice_amount,close_date')
const t = new Map(tx.map((x) => [x.id, x]))
for (const e of ev) console.log(e.status, e.due_date, e.billing_date, e.amount, e.invoice_number, t.get(e.transaction_id)?.client_name, '|', e.description)
const { data: cl } = await svc.from('clients').select('id,name,payment_terms').ilike('name', '%דיבור%'); console.log('CL', JSON.stringify(cl))
for (const c of cl) console.log('DEALS', JSON.stringify(tx.filter((x) => x.client_id === c.id)))
