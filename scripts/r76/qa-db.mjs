// Repair 76 — the DB guard on [TEST-R76] deals only: SQL (service role) + REST with a real admin JWT + the save RPC.
import { svc, sql, anon, state, check, summary, TAG } from './lib.mjs'
const s = state()
const ST = (await svc.from('service_types').select('id').eq('name', 'גיוס').single()).data.id
const mk = async (pos, o = {}) => {
  const r = await svc.from('transactions').insert({ kind: 'service', client_id: s.clients.A, client_name: `${TAG} לקוח מקדמה`, service_type: 'גיוס', service_type_id: ST,
    service_lead: `${TAG} admin`, entry_date: '2026-12-10', billing_month: 12, billing_year: 2026, position_name: pos, commission_percent: 120, salary: 45000, net_invoice_amount: 54000,
    custom_fields: { position_number: '7601', position_name: pos }, approved_at: new Date().toISOString(), needs_approval: false, ...o }).select('id').single()
  if (r.error) throw new Error(r.error.message); return r.data.id
}
const ins = (tx, o) => svc.from('billing_events').insert({ transaction_id: tx, event_index: o.i, amount: o.amount, description: o.d, billing_date: '2026-12-10', status: o.status ?? 'pending', advance_applied: o.adv ?? 0 }).select('id')
const NC = await mk(`${TAG} guard no-candidate`)
const WC = await mk(`${TAG} guard with-candidate`, { candidate_name: `${TAG} מועמד` })
const NUM = await mk(`${TAG} guard number-only`, { custom_fields: { position_number: '7602', candidate_number: '77' } })
let r = await ins(NC, { i: 1, amount: 5000, d: 'גיוס · מקדמה', adv: 5000, status: 'to_bill' })
check('no candidate: the ADVANCE insert is allowed', !r.error, r.error?.message)
r = await ins(NC, { i: 2, amount: 14700, d: 'גיוס · 30%' })
check('no candidate: placement insert REJECTED (service role too) — placement_event_needs_candidate', !!r.error && r.error.message.includes('placement_event_needs_candidate'), r.error?.message)
r = await ins(NC, { i: 2, amount: 14700, d: 'תשלום ידני' })
check('no candidate: a manual (non-advance) event REJECTED', !!r.error && r.error.message.includes('placement_event_needs_candidate'))
r = await ins(NC, { i: 3, amount: 100, d: 'גיוס · 70%', status: 'cancelled' })
check('no candidate: a CANCELLED placement row may be inserted (never counts)', !r.error, r.error?.message)
const canc = r.data?.[0]?.id
r = await svc.from('billing_events').update({ status: 'pending' }).eq('id', canc).select('id')
check('no candidate: re-activating it (cancelled → pending) REJECTED', !!r.error && r.error.message.includes('placement_event_needs_candidate'), r.error?.message)
const advId = (await svc.from('billing_events').select('id').eq('transaction_id', NC).eq('event_index', 1).single()).data.id
r = await svc.from('billing_events').update({ advance_applied: 0, description: 'גיוס · 30%' }).eq('id', advId).select('id')
check('no candidate: turning the advance into a placement event REJECTED', !!r.error && r.error.message.includes('placement_event_needs_candidate'))
r = await svc.from('billing_events').update({ status: 'to_bill', billing_date: '2026-12-11' }).eq('id', advId).select('id')
check('no candidate: ordinary updates of the advance still work', !r.error, r.error?.message)
r = await ins(WC, { i: 1, amount: 14700, d: 'גיוס · 30%' })
check('with candidate name: placement insert allowed (unchanged)', !r.error, r.error?.message)
r = await ins(NUM, { i: 1, amount: 14700, d: 'גיוס · 30%' })
check('with candidate NUMBER only: placement insert allowed', !r.error, r.error?.message)
// REST with a real admin JWT (the dialog's "+ הוסף אירוע" path)
const a = anon(); const { error: le } = await a.auth.signInWithPassword({ email: s.users.admin.email, password: s.users.admin.password })
check('admin login', !le, le?.message)
r = await a.from('billing_events').insert({ transaction_id: NC, event_index: 4, amount: 34300, description: 'גיוס · 70%', billing_date: '2027-01-24', status: 'pending' }).select('id')
check('REST as admin: placement insert on the no-candidate deal REJECTED', !!r.error && r.error.message.includes('placement_event_needs_candidate'), r.error?.message)
// the save RPC as admin: p_events with placement drafts on a no-candidate deal → whole save rejected (atomic)
const before = (await svc.from('transactions').select('work_start_date').eq('id', NC).single()).data
r = await a.rpc('save_transaction_with_events', { p_mode: 'update', p_id: NC, p_payload: { work_start_date: '2026-12-10', position_name: `${TAG} guard no-candidate` },
  p_events: [{ event_index: 5, amount: 14700, description: 'גיוס · 30%', billing_date: '2026-12-10', status: 'pending', advance_applied: 0 }], p_flip_to_bill: false, p_work_end_date: null })
const after = (await svc.from('transactions').select('work_start_date').eq('id', NC).single()).data
check('save RPC carrying a placement draft for a no-candidate deal → rejected, NOTHING saved (atomic)', !!r.error && r.error.message.includes('placement_event_needs_candidate') && after.work_start_date === before.work_start_date, r.error?.message)
const evs = (await svc.from('billing_events').select('event_index, description, status').eq('transaction_id', NC).order('event_index')).data
check('no-candidate deal ends with: advance + the cancelled row only', JSON.stringify(evs.map((e) => [e.event_index, e.status])) === JSON.stringify([[1, 'to_bill'], [3, 'cancelled']]), JSON.stringify(evs))
await a.auth.signOut()
summary()
