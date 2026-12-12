// read-only: the R66 E/F/G inputs on real data
import { C, loadReal } from './engine.mjs'
import { svc } from './lib.mjs'
const d = await loadReal()
const today = d.today, [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
const [ev, tx, st, cl, hr, hrAll] = await Promise.all([
  svc.from('billing_events').select('*'), svc.from('transactions').select('*'), svc.from('service_types').select('id, name'),
  svc.from('clients').select('id, name, hourly_rate'), svc.from('hours_log').select('client_id, client_name, hours').eq('month', m).eq('year', y).is('billed_transaction_id', null),
  svc.from('hours_log').select('id, client_id, client_name, hours, month, year, visit_date, hours_category, profile_id').is('billed_transaction_id', null),
])
const pic = C.buildPicture({ events: ev.data, deals: tx.data, serviceNameById: new Map(st.data.map((s) => [s.id, s.name])), clients: cl.data, hours: hr.data, today })
console.log('row4.remainder total', pic.row4.remainderTotal / 100, 'n', pic.row4.remainder.length)
for (const i of pic.row4.remainder) {
  const t = tx.data.find((x) => x.id === i.dealId)
  console.log('\nREM', i.amount / 100, '|', i.client, '|', i.desc, '| net', t.net_invoice_amount, 'cf.net', t.custom_fields?.net_invoice_amount, 'comm', t.commission_amount, 'ps', t.placement_status, 'svc', st.data.find((s) => s.id === t.service_type_id)?.name, 'lead', t.service_lead, 'close', t.close_date, 'start', t.work_start_date, 'notes', JSON.stringify(t.notes), 'id', t.id)
  for (const e of ev.data.filter((e) => e.transaction_id === t.id).sort((a, b) => a.event_index - b.event_index))
    console.log('   ev', e.event_index, e.amount, e.status, e.description, 'bill', e.billing_date, 'inv', e.invoice_number, 'paid', e.payment_date, 'rcpt', e.receipt_number, 'adv', e.advance_applied)
}
console.log('\nrow5', JSON.stringify(pic.row5.months.map((x) => ({ k: x.key, billed: x.billed / 100, planned: x.planned / 100, total: x.total / 100 }))))
console.log('row7', pic.row7.total / 100, JSON.stringify(pic.row7.items.map((i) => [i.client, i.text, i.amount / 100])))
const by = {}
for (const h of hrAll.data) { const k = `${h.year}-${String(h.month).padStart(2, '0')}`; by[k] = by[k] ?? { rows: 0, hours: 0, clients: new Set() }; by[k].rows++; by[k].hours += Number(h.hours) || 0; by[k].clients.add(h.client_name) }
console.log('unbilled hours by work month', JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, { rows: v.rows, hours: v.hours, clients: [...v.clients] }]))))
console.log('rates', JSON.stringify(cl.data.filter((c) => c.hourly_rate).map((c) => [c.name, c.hourly_rate])))
