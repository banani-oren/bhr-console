// read-only: hours deals of the clients with unbilled hours, vs the unbilled hours by month
import { svc } from './lib.mjs'
const { data: hrs } = await svc.from('hours_log').select('client_id, client_name, hours, month, year, billed_transaction_id')
const clients = [...new Set(hrs.filter((h) => !h.billed_transaction_id).map((h) => h.client_id))]
const { data: tx } = await svc.from('transactions').select('id, client_id, client_name, kind, service_type, period_start, period_end, hours_total, hourly_rate_used, net_invoice_amount, close_date, notes').in('client_id', clients).order('period_start')
const { data: ev } = await svc.from('billing_events').select('transaction_id, amount, status, invoice_number, payment_date').in('transaction_id', tx.map((t) => t.id))
for (const t of tx) {
  const linked = hrs.filter((h) => h.billed_transaction_id === t.id).reduce((s, h) => s + Number(h.hours), 0)
  const e = ev.filter((x) => x.transaction_id === t.id).map((x) => `${x.amount}/${x.status}/${x.invoice_number ?? '-'}/${x.payment_date ?? '-'}`).join(' ')
  console.log(t.client_name.slice(0, 14), t.kind, t.service_type, t.period_start, '→', t.period_end, 'hrs', t.hours_total, 'linkedHrs', linked, 'net', t.net_invoice_amount, '|', e, '|', (t.notes ?? '').slice(0, 30))
}
const by = {}
for (const h of hrs) { const k = `${h.client_name.slice(0, 14)} ${h.year}-${String(h.month).padStart(2, '0')}`; by[k] = by[k] ?? [0, 0]; by[k][h.billed_transaction_id ? 0 : 1] += Number(h.hours) }
console.log(JSON.stringify(by, null, 0))
