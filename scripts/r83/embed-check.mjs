// Repair 83: read-only — the BillingReports select (nested clients embed) parses and returns the fields.
import { svc } from '../r76/lib.mjs'
const { data, error } = await svc.from('billing_events')
  .select('id, transactions!inner(client_name, work_start_date, warranty_end_date, clients(payment_split_json, warranty_days))')
  .limit(3)
console.log(error ? 'ERROR ' + error.message : JSON.stringify(data.map((r) => ({ ws: r.transactions.work_start_date, we: r.transactions.warranty_end_date, cl: r.transactions.clients && Object.keys(r.transactions.clients) }))))
