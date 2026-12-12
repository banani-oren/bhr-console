import { svc } from '../r66/lib.mjs'
const { data: c } = await svc.from('clients').select('id, name').ilike('name', '%אגד%')
console.log('clients', JSON.stringify(c))
const { data: t1 } = await svc.from('transactions').select('id, client_id, client_name, position_name, net_invoice_amount, entry_date, close_date, service_type').or(`position_name.ilike.%canva%,client_id.in.(${c.map((x) => x.id).join(',')})`)
console.log(JSON.stringify(t1, null, 1))
const { data: ev } = await svc.from('billing_events').select('id, transaction_id, amount, status, description, invoice_number, payment_date, receipt_number').in('transaction_id', t1.map((t) => t.id))
console.log(JSON.stringify(ev, null, 1))
const { data: a } = await svc.from('audit_log').select('occurred_at, actor_name, action, changes').eq('row_id', 'b27403ef-edef-4294-a56f-b727132ebd90').order('occurred_at')
console.log(JSON.stringify(a, null, 1).slice(0, 3000))
