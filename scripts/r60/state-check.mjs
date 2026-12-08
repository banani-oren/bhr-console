// Repair 60 — read-only DB look at the bills named in the prompt + console-issued documents without an allocation.
import { svc } from './lib.mjs'
const cols = 'id, transaction_id, event_index, amount, advance_applied, status, invoice_number, invoice_date, receipt_number, payment_date, paperless_issue_status, paperless_document_id, paperless_pdf_path, paperless_tax_confirm, paperless_receipt_status, paperless_receipt_document_id, paperless_receipt_pdf_path, paperless_receipt_tax_confirm, invoice_sent, description, cancelled_reason'
const { data: named } = await svc.from('billing_events').select(cols).in('invoice_number', ['10184', '10172', '10182', '10176'])
for (const e of named ?? []) {
  const { data: t } = await svc.from('transactions').select('id, client_name, position_name, candidate_name, service_lead, salary, commission_percent, net_invoice_amount, entry_date, close_date, work_start_date, placement_status, custom_fields, created_at').eq('id', e.transaction_id).single()
  const { data: sibs } = await svc.from('billing_events').select('event_index, amount, advance_applied, status, invoice_number, receipt_number').eq('transaction_id', e.transaction_id).order('event_index')
  console.log(JSON.stringify({ ev: e, deal: { ...t, custom_fields: { position_number: t.custom_fields?.position_number, candidate_number: t.custom_fields?.candidate_number, final_salary: t.custom_fields?.final_salary } }, sibs }, null, 1))
}
const { data: issued } = await svc.from('billing_events').select('id, invoice_number, receipt_number, amount, paperless_issue_status, paperless_tax_confirm, paperless_receipt_status, paperless_receipt_tax_confirm').or('paperless_issue_status.eq.issued,paperless_receipt_status.eq.issued')
console.log('console-issued:', JSON.stringify(issued, null, 1))
