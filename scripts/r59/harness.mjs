// Repair 59 — the protected-event predicate through the REAL set_placement_status RPC (throwaway admin JWT).
// [TEST-R59] data only. No Paperless, no e-mail. Paperless columns are set with the service role (allowed by the guard).
// Each case: e1 ₪1000 billing_date 2026-12-01 (survives by date), e2 ₪600 2027-03-01 PROTECTED, e3 ₪1400 2027-03-01 plain.
import { svc, signIn, makeDeal, getEvent, TAG } from './lib.mjs'
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra).slice(0, 400)}`) }
const { client } = await signIn('admin')
const D = '2026-12-02', D2 = '2026-12-03'
const rpc = async (id, status, date, dry = false) => {
  const r = await client.rpc('set_placement_status', { p_transaction_id: id, p_status: status, p_date: date, p_dry_run: dry })
  if (r.error) throw new Error(r.error.message)
  return r.data
}
const deal = async (id) => (await svc.from('transactions').select('net_invoice_amount,placement_original_net,placement_status,placement_status_date,custom_fields').eq('id', id).single()).data
const evs = async (id) => (await svc.from('billing_events').select('*').eq('transaction_id', id).order('event_index')).data
const sumLive = (es) => es.filter((e) => e.status !== 'cancelled').reduce((a, e) => a + Math.round(Number(e.amount) * 100), 0) / 100
const pick = (e) => ({ status: e.status, cancelled_reason: e.cancelled_reason, invoice_number: e.invoice_number, receipt_number: e.receipt_number, pi: e.paperless_issue_status, pr: e.paperless_receipt_status, amount: Number(e.amount) })

const CASES = [
  { key: 'issuing', patch: { paperless_issue_status: 'issuing', paperless_issue_started_at: new Date().toISOString() }, unknown: false },
  { key: 'unknown', patch: { paperless_issue_status: 'unknown' }, unknown: true },
  { key: 'issued', patch: { paperless_issue_status: 'issued' }, unknown: false },
  { key: 'invoice number only', patch: { invoice_number: '59001' }, unknown: false },
  { key: 'receipt unknown', patch: { paperless_receipt_status: 'unknown' }, unknown: true },
  { key: 'receipt number', patch: { receipt_number: '59501' }, unknown: false },
]

for (const c of CASES) {
  const d = await makeDeal({ label: c.key, events: [{ amount: 1000, advance: 1000, status: 'to_bill' }, { amount: 600, status: 'pending' }, { amount: 1400, status: 'pending' }] })
  const [e1, e2, e3] = d.events
  await svc.from('billing_events').update({ billing_date: '2027-03-01' }).in('id', [e2.id, e3.id])
  const up = await svc.from('billing_events').update(c.patch).eq('id', e2.id)
  if (up.error) { check(`[${c.key}] setup`, false, up.error.message); continue }
  const before = (await evs(d.dealId)).map(pick)
  const netBefore = Number((await deal(d.dealId)).net_invoice_amount)

  // dry run: same answer, nothing written
  const dry = await rpc(d.dealId, 'not_completed', D, true)
  const w = (dry.warnings ?? []).find((x) => x.id === e2.id)
  check(`[${c.key}] dry run: protected event kept + warning issued_after_status_date`, (dry.kept ?? []).some((x) => x.id === e2.id) && w?.code === 'issued_after_status_date', dry)
  check(`[${c.key}] dry run: paperless_unknown = ${c.unknown}`, w?.paperless_unknown === c.unknown, w)
  check(`[${c.key}] dry run: only the plain future event is cancelled`, (dry.cancelled ?? []).length === 1 && dry.cancelled[0].id === e3.id, dry.cancelled)
  check(`[${c.key}] dry run: new_net 1600`, Number(dry.new_net) === 1600, dry.new_net)
  check(`[${c.key}] dry run wrote nothing`, JSON.stringify((await evs(d.dealId)).map(pick)) === JSON.stringify(before) && Number((await deal(d.dealId)).net_invoice_amount) === netBefore)

  // real fall
  const r = await rpc(d.dealId, 'not_completed', D)
  const after = await evs(d.dealId)
  const a2 = after.find((x) => x.id === e2.id), a3 = after.find((x) => x.id === e3.id), a1 = after.find((x) => x.id === e1.id)
  check(`[${c.key}] fall: protected event NOT cancelled, state untouched`, JSON.stringify(pick(a2)) === JSON.stringify(before[1]), pick(a2))
  check(`[${c.key}] fall: warning returned`, (r.warnings ?? []).some((x) => x.id === e2.id && x.code === 'issued_after_status_date'), r.warnings)
  check(`[${c.key}] fall: survivor by date kept, plain future cancelled (placement_not_completed)`, a1.status !== 'cancelled' && a3.status === 'cancelled' && a3.cancelled_reason === 'placement_not_completed')
  const dl = await deal(d.dealId)
  check(`[${c.key}] fall: net = Σ survivors (1600) incl. mirror; original 3000 kept`, Number(dl.net_invoice_amount) === sumLive(after) && sumLive(after) === 1600 && Number(dl.custom_fields?.net_invoice_amount ?? 1600) === 1600 && Number(dl.placement_original_net) === 3000, dl)

  // re-apply same status + date → no-op (net already = Σ)
  const re = await rpc(d.dealId, 'not_completed', D)
  check(`[${c.key}] re-apply same date → noop`, re.noop === true && !re.resynced, re)
  // different date → restore + re-apply, protected still kept
  const rd = await rpc(d.dealId, 'not_completed', D2)
  const afterD2 = await evs(d.dealId)
  check(`[${c.key}] re-apply new date: protected kept, net 1600`, afterD2.find((x) => x.id === e2.id).status !== 'cancelled' && Number(rd.new_net) === 1600 && (rd.warnings ?? []).some((x) => x.id === e2.id), rd)

  // reversal → exactly the original state
  const rv = await rpc(d.dealId, 'active', null)
  const rest = (await evs(d.dealId)).map(pick)
  const dl2 = await deal(d.dealId)
  check(`[${c.key}] reverse: only the cancelled event restored`, (rv.restored ?? []).length === 1 && rv.restored[0].id === e3.id, rv.restored)
  check(`[${c.key}] reverse: events identical to before the fall`, JSON.stringify(rest) === JSON.stringify(before), { rest, before })
  check(`[${c.key}] reverse: net 3000, status active, original cleared`, Number(dl2.net_invoice_amount) === 3000 && dl2.placement_status === 'active' && dl2.placement_original_net == null && dl2.placement_status_date == null, dl2)
}

// A plain deal (no protected event) behaves exactly as Repair 40/48: both future events cancelled, net 1000.
{
  const d = await makeDeal({ label: 'plain' })
  await svc.from('billing_events').update({ billing_date: '2027-03-01' }).in('id', [d.events[1].id, d.events[2].id])
  const r = await rpc(d.dealId, 'not_completed', D)
  check('[plain] both future events cancelled, no warnings, net 1000', (r.cancelled ?? []).length === 2 && (r.warnings ?? []).length === 0 && Number(r.new_net) === 1000, r)
  // resync path still works: a protected-free stale net is re-synced by re-apply (set a wrong net under the placement flag-free path is impossible via trigger, so check noop)
  const re = await rpc(d.dealId, 'not_completed', D)
  check('[plain] re-apply → noop', re.noop === true, re)
  const rv = await rpc(d.dealId, 'active', null)
  check('[plain] reverse restores 2, net 3000', (rv.restored ?? []).length === 2 && Number(rv.new_net) === 3000, rv)
}
// A failed issue is NOT protected (ordinary pending event, Repair 45 D6).
{
  const d = await makeDeal({ label: 'failed' })
  await svc.from('billing_events').update({ billing_date: '2027-03-01' }).in('id', [d.events[1].id, d.events[2].id])
  await svc.from('billing_events').update({ paperless_issue_status: 'failed' }).eq('id', d.events[1].id)
  const r = await rpc(d.dealId, 'not_completed', D, true)
  check('[failed] a failed issue is cancelled like any pending event (dry run)', (r.cancelled ?? []).some((x) => x.id === d.events[1].id) && (r.warnings ?? []).length === 0, r)
}
console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAIL` : ''}`)
process.exit(fails ? 1 : 0)
