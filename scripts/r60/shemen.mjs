// Repair 60 Part B2 — read-only: every deal + event of שמן מרוקאי, and any event whose number contains 10182.
import { svc } from './lib.mjs'
const { data: cl } = await svc.from('clients').select('id, name, paperless_client_id').ilike('name', '%מרוקאי%')
console.log('clients', JSON.stringify(cl))
const ids = cl.map((c) => c.id)
const { data: deals } = await svc.from('transactions').select('id, client_id, client_name, position_name, candidate_name, service_lead, salary, commission_percent, net_invoice_amount, entry_date, close_date, work_start_date, placement_status, custom_fields, created_at').or(`client_id.in.(${ids.join(',')}),client_name.ilike.%מרוקאי%`)
for (const t of deals) {
  const { data: ev } = await svc.from('billing_events').select('id, event_index, amount, advance_applied, status, billing_date, invoice_number, invoice_date, receipt_number, payment_date, paperless_issue_status, paperless_document_id, paperless_tax_confirm, paperless_receipt_status, description, created_at').eq('transaction_id', t.id).order('event_index')
  console.log('\nDEAL', t.id, t.client_name, '|', t.position_name, '|', t.candidate_name, '| lead', t.service_lead, '| salary', t.salary, 'final', t.custom_fields?.final_salary, '| %', t.commission_percent, '| net', t.net_invoice_amount, '| pos', t.custom_fields?.position_number, 'cand', t.custom_fields?.candidate_number, '| entry', t.entry_date, 'close', t.close_date, 'start', t.work_start_date, '|', t.placement_status, '| created', t.created_at)
  for (const e of ev) console.log('  ', JSON.stringify(e))
}
const { data: any } = await svc.from('billing_events').select('id, transaction_id, invoice_number, receipt_number').or('invoice_number.ilike.%10182%,receipt_number.ilike.%10182%,invoice_number.ilike.%10172%')
console.log('\nnumber matches', JSON.stringify(any))
const { data: aud } = await svc.from('audit_log').select('occurred_at, actor_name, action, row_id, changes').eq('table_name', 'billing_events').ilike('changes::text', '%10182%').limit(20)
console.log('\naudit 10182', JSON.stringify(aud, null, 1))
