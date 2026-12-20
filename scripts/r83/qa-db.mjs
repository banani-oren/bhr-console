// Repair 83 — live server checks ([TEST-R83] only): the DEPLOYED recruiter-save-deal generates the guarantee payment
// at warranty − 10 (and a single-entry guarantee-tied agreement too); seeded engine rows; real data untouched.
import { svc, anon, sql, check, summary, state, URL_, TAG } from './lib.mjs'
const s = state()
const a = anon()
const { error: le } = await a.auth.signInWithPassword({ email: s.users.recruiter.email, password: s.users.recruiter.password })
check('recruiter signs in', !le, le?.message)
const ST = (await svc.from('service_types').select('id').eq('name', 'גיוס').single()).data.id
const mkPayload = (client, pos, cand, start, warranty) => ({ kind: 'service', client_id: client.id, client_name: client.name, service_type: 'גיוס', service_type_id: ST,
  service_lead: s.users.recruiter.name, entry_date: '2026-12-01', position_name: pos, candidate_name: cand, work_start_date: start, warranty_end_date: warranty,
  close_date: '2026-12-01', salary: 10000, commission_percent: 100, needs_approval: true,
  custom_fields: { salary: 10000, commission_percent: 100, candidate_name: cand, position_name: pos, position_number: '8399', candidate_number: '98399' } })
const call = async (body) => {
  const { data: { session } } = await a.auth.getSession()
  const r = await fetch(`${URL_}/functions/v1/recruiter-save-deal`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json() }
}
let r = await call({ mode: 'insert', payload: mkPayload(s.clients.A, `${TAG} recruiter 30-70`, `${TAG} מועמד מגייסת`, '2027-01-04', '2027-03-05'), final_salary_changed: false })
check('recruiter-save-deal (deployed v12) insert → 200 + id', r.status === 200 && !!r.body.id, JSON.stringify(r))
let ev = (await svc.from('billing_events').select('event_index, description, billing_date').eq('transaction_id', r.body.id).order('event_index')).data
check('server engine: 30% start + 15 = 2027-01-19 · 70% warranty − 10 = 2027-02-23', JSON.stringify(ev.map((e) => e.billing_date)) === '["2027-01-19","2027-02-23"]', JSON.stringify(ev))
const idA = r.body.id
r = await call({ mode: 'insert', payload: mkPayload(s.clients.B, `${TAG} recruiter single`, `${TAG} מועמד יחיד`, '2027-01-04', '2027-03-05'), final_salary_changed: false })
ev = (await svc.from('billing_events').select('event_index, description, billing_date').eq('transaction_id', r.body.id).order('event_index')).data
check('server engine: single entry 100%/60 = warranty_days 60 → guarantee-tied, 2027-02-23', r.status === 200 && JSON.stringify(ev.map((e) => e.billing_date)) === '["2027-02-23"]', JSON.stringify(ev))
// update: the recruiter edits the warranty end → the open 70% follows on the save
r = await call({ mode: 'update', id: idA, payload: mkPayload(s.clients.A, `${TAG} recruiter 30-70`, `${TAG} מועמד מגייסת`, '2027-01-04', '2027-03-15'), final_salary_changed: false })
ev = (await svc.from('billing_events').select('event_index, billing_date').eq('transaction_id', idA).order('event_index')).data
check('recruiter edits warranty → 2027-03-15 − 10 = 2027-03-05 on save', r.status === 200 && JSON.stringify(ev.map((e) => e.billing_date)) === '["2027-01-19","2027-03-05"]', JSON.stringify(ev))
await a.auth.signOut()
// seeded rows (engine): D1..D4
const d = s.deals
const evOf = async (id) => (await svc.from('billing_events').select('event_index, billing_date, status').eq('transaction_id', id).order('event_index')).data.map((e) => e.billing_date)
check('D1 30/70: 2026-12-30 · 2027-02-03', JSON.stringify(await evOf(d.D1.id)) === '["2026-12-30","2027-02-03"]')
check('D2 single: 2027-01-20', JSON.stringify(await evOf(d.D2.id)) === '["2027-01-20"]')
check('D4 clamp: 70% = first payment 2026-12-16', JSON.stringify(await evOf(d.D4.id)) === '["2026-12-16","2026-12-16"]')
// real data: still 0 open גיוס events, billed/paid count unchanged
const real = await sql(`select e.status, count(*) n from billing_events e join transactions t on t.id = e.transaction_id where t.service_type = 'גיוס' and t.client_name not like '${TAG}%' group by 1 order by 1`)
check('real גיוס events unchanged: billed 12 · cancelled 1 · paid 47, none open', JSON.stringify(real.body) === JSON.stringify([{ status: 'billed', n: 12 }, { status: 'cancelled', n: 1 }, { status: 'paid', n: 47 }]), JSON.stringify(real.body))
summary()
