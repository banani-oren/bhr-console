// read-only: shape of every גיוס deal (close_date / candidate / work_start) — which signal means "placement not filled"?
import { svc } from './lib.mjs'
const st = new Map((await svc.from('service_types').select('id,name')).data.map((s) => [s.id, s.name]))
const { data: tx } = await svc.from('transactions').select('id, client_name, position_name, candidate_name, service_type, service_type_id, close_date, entry_date, work_start_date, placement_status, net_invoice_amount, created_at')
const { data: ev } = await svc.from('billing_events').select('transaction_id, amount, status')
const g = tx.filter((t) => ((t.service_type_id ? st.get(t.service_type_id) : null) ?? t.service_type) === 'גיוס' && t.placement_status !== 'not_completed')
const k = (t) => `close:${t.close_date ? 'Y' : 'N'} cand:${(t.candidate_name ?? '').trim() ? 'Y' : 'N'} start:${t.work_start_date ? 'Y' : 'N'}`
const by = {}
for (const t of g) (by[k(t)] ??= []).push(t)
for (const [key, list] of Object.entries(by)) {
  console.log(key, list.length)
  if (!key.includes('cand:Y start:Y')) for (const t of list) {
    const evs = ev.filter((e) => e.transaction_id === t.id && e.status !== 'cancelled')
    const rem = Number(t.net_invoice_amount ?? 0) - evs.reduce((s, e) => s + Number(e.amount), 0)
    console.log('    ', t.client_name, '|', t.position_name, '|', t.candidate_name, '| close', t.close_date, '| entry', t.entry_date, '| start', t.work_start_date, '| net', t.net_invoice_amount, '| remainder', rem, '| created', t.created_at?.slice(0, 10))
  }
}
