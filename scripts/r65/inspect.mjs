// read-only: the deals behind the "ללא מועד" remainders
import { svc } from './lib.mjs'
const st = new Map((await svc.from('service_types').select('id,name')).data.map((s) => [s.id, s.name]))
const { data: tx } = await svc.from('transactions').select('id, client_name, position_name, candidate_name, service_type, service_type_id, close_date, entry_date, work_start_date, placement_status, net_invoice_amount, needs_approval, approved_at, custom_fields').in('client_name', ['contguard', 'גרואו פיימנטס בע"מ', 'אלדר שיווק פרוייקטים (2000) בע"מ', 'אגד חברה לתחבורה בע"מ'])
for (const t of tx) {
  const { data: ev } = await svc.from('billing_events').select('event_index, amount, status, description, billing_date, invoice_number, payment_date').eq('transaction_id', t.id).order('event_index')
  console.log(JSON.stringify({ client: t.client_name, pos: t.position_name, cand: t.candidate_name, st: t.service_type, stName: st.get(t.service_type_id), close: t.close_date, entry: t.entry_date, start: t.work_start_date, ps: t.placement_status, net: t.net_invoice_amount, final_salary: t.custom_fields?.final_salary }))
  for (const e of ev) console.log('    ', JSON.stringify(e))
}
