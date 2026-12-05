// D3 DB QA — [TEST-R48] data only.
import { svc, sql, signIn, makeDeal, TAG } from './lib.mjs'
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + JSON.stringify(x)}`) }
const { client } = await signIn('admin')
const net = async (id) => { const r = (await svc.from('transactions').select('net_invoice_amount,placement_original_net,placement_status,custom_fields').eq('id', id).single()).data; return r }
const ev = [{ amount: 1000, status: 'billed' }, { amount: 600, status: 'pending' }, { amount: 1400, status: 'pending' }]
// A: fallen deal, 2 surviving events -> delete one
const a = await makeDeal({ events: ev, label: 'A' })
await svc.from('transactions').update({ net_invoice_amount: 3000, custom_fields: { net_invoice_amount: 3000 } }).eq('id', a.dealId)
let r = await client.rpc('set_placement_status', { p_transaction_id: a.dealId, p_status: 'not_completed', p_date: '2026-12-01' })
check('A fall ok', !r.error, r.error)
let n = await net(a.dealId); check('A net after fall = Σ survivors (3000)', Number(n.net_invoice_amount) === 3000, n)
const evs = (await svc.from('billing_events').select('id,amount,status').eq('transaction_id', a.dealId).order('event_index')).data
check('A all 3 survive (dates<=D)', evs.filter((e) => e.status !== 'cancelled').length === 3, evs)
await svc.from('billing_events').delete().eq('id', evs[2].id)
n = await net(a.dealId); check('A delete 1400 -> net 1600', Number(n.net_invoice_amount) === 1600 && Number(n.custom_fields.net_invoice_amount) === 1600, n)
check('A original kept 3000', Number(n.placement_original_net) === 3000, n)
// hand-cancel
await svc.from('billing_events').update({ status: 'cancelled' }).eq('id', evs[1].id)
n = await net(a.dealId); check('A hand-cancel 600 -> net 1000', Number(n.net_invoice_amount) === 1000, n)
// insert manual event
await svc.from('billing_events').insert({ transaction_id: a.dealId, event_index: 9, amount: 250, description: TAG + ' manual', billing_date: '2026-12-01', status: 'pending' })
n = await net(a.dealId); check('A manual insert 250 -> net 1250', Number(n.net_invoice_amount) === 1250, n)
// reversal
r = await client.rpc('set_placement_status', { p_transaction_id: a.dealId, p_status: 'active', p_date: null })
check('A reverse ok', !r.error, r.error)
n = await net(a.dealId); check('A reversed -> original 3000, active, orig cleared', Number(n.net_invoice_amount) === 3000 && n.placement_status === 'active' && n.placement_original_net === null, n)
// B: non-fallen delete unchanged
const b = await makeDeal({ events: ev, label: 'B' })
await svc.from('transactions').update({ net_invoice_amount: 3000 }).eq('id', b.dealId)
const bev = (await svc.from('billing_events').select('id').eq('transaction_id', b.dealId).order('event_index')).data
await svc.from('billing_events').delete().eq('id', bev[2].id)
n = await net(b.dealId); check('B active deal: delete leaves net 3000', Number(n.net_invoice_amount) === 3000, n)
// C: the stale-resync path via RPC
const c = await makeDeal({ events: ev, label: 'C' })
await client.rpc('set_placement_status', { p_transaction_id: c.dealId, p_status: 'not_completed', p_date: '2026-12-01' })
await sql(`alter table billing_events disable trigger trg_billing_events_sync_fallen_net`)
const cev = (await svc.from('billing_events').select('id').eq('transaction_id', c.dealId).order('event_index')).data
await svc.from('billing_events').delete().eq('id', cev[2].id)
await sql(`alter table billing_events enable trigger trg_billing_events_sync_fallen_net`)
n = await net(c.dealId); check('C stale net simulated (3000)', Number(n.net_invoice_amount) === 3000, n)
r = await client.rpc('set_placement_status', { p_transaction_id: c.dealId, p_status: 'not_completed', p_date: '2026-12-01' })
n = await net(c.dealId); check('C re-apply resyncs -> 1600', !r.error && Number(n.net_invoice_amount) === 1600 && Number(n.placement_original_net) === 3000, [r.error, n])
r = await client.rpc('set_placement_status', { p_transaction_id: c.dealId, p_status: 'not_completed', p_date: '2026-12-01' })
check('C second re-apply = noop', r.data?.noop === true, r.data)
console.log(fails ? `FAILS: ${fails}` : 'ALL PASS')
