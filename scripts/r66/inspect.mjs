// read-only: the deals behind R66 B + C
import { svc } from './lib.mjs'
const st = new Map((await svc.from('service_types').select('id,name')).data.map((s) => [s.id, s.name]))
const { data: tx } = await svc.from('transactions').select('*').or('client_name.ilike.%contguard%,client_name.ilike.%גרואו%,client_name.ilike.%דיבור%')
for (const t of tx) {
  const { data: ev } = await svc.from('billing_events').select('*').eq('transaction_id', t.id).order('event_index')
  const { custom_fields, ...rest } = t
  console.log(JSON.stringify({ ...rest, stName: st.get(t.service_type_id), cf: custom_fields }))
  for (const e of ev) console.log('    ', JSON.stringify(e))
}
const { data: b } = await svc.from('cashflow_bank_balances').select('*'); console.log('BAL', JSON.stringify(b))
const { data: s } = await svc.from('cashflow_settings').select('*'); console.log('SET', JSON.stringify(s))
const { data: x } = await svc.from('cashflow_expenses').select('*').ilike('name', '%alljobs%'); console.log('EXP', JSON.stringify(x))
