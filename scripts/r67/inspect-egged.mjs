// read-only: every אגד deal + its events (Repair 67 F2)
import { svc } from '../r66/lib.mjs'
const { data: tx, error } = await svc.from('transactions').select('*').ilike('client_name', '%אגד%')
if (error) throw error
const ids = tx.map((t) => t.id)
const { data: ev } = await svc.from('billing_events').select('*').in('transaction_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
const { data: hrs } = await svc.from('hours_log').select('id, billed_transaction_id').in('billed_transaction_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
for (const t of tx.sort((a, b) => (a.entry_date ?? '').localeCompare(b.entry_date ?? ''))) {
  console.log('\nDEAL', t.id, '|', t.client_name, '|', t.position_name, '|', t.candidate_name, '| svc', t.service_type, '| net', t.net_invoice_amount, '| cf', JSON.stringify(t.custom_fields), '| entry', t.entry_date, 'close', t.close_date, '| notes', JSON.stringify(t.notes), '| lead', t.service_lead)
  for (const e of ev.filter((e) => e.transaction_id === t.id)) console.log('   ev', e.event_index, e.amount, e.status, e.description, 'inv', e.invoice_number, 'paid', e.payment_date, 'rcpt', e.receipt_number, 'pl', e.paperless_issue_status, e.paperless_document_id, e.paperless_receipt_status)
  const h = hrs.filter((x) => x.billed_transaction_id === t.id).length
  if (h) console.log('   hours linked', h)
}
