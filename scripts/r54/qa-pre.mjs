// Repair 54 QA, phase 1 (before deactivation): summary RPC, role gates, delete gate, A's live tokens + checksums.
import { sql, state, saveState, signIn, check, done, fn, anon } from './lib.mjs'
const s = state()
const A = s.users.A, C = s.users.C
const admin = await signIn('admin')
const b = await signIn('B')

// summary as admin
const { data: sum, error } = await admin.client.rpc('user_offboarding_summary', { p_user_id: A.id })
check('summary (admin) ok', !error, error?.message)
const ids = (sum?.open_deals ?? []).map((d) => d.id)
check('open_deals = P (open placement) + W (awaiting collection)', ids.length === 2 && ids.includes(s.tx.P) && ids.includes(s.tx.W), sum?.open_deals)
const P = sum.open_deals.find((d) => d.id === s.tx.P), W = sum.open_deals.find((d) => d.id === s.tx.W)
check('P flagged is_open_placement, W awaiting_collection with unpaid 12000', P?.is_open_placement === true && W?.awaiting_collection === true && Number(W?.unpaid_amount) === 12000, { P, W })
check('unbilled_hours = 1 row · 2.5 h', sum.unbilled_hours.count === 1 && Number(sum.unbilled_hours.hours) === 2.5, sum.unbilled_hours)
check('pending_edit_requests = 1', sum.pending_edit_requests === 1)
check('record_counts: attendance 2, edit 1, hours 2, lead 2', sum.record_counts.attendance_log === 2 && sum.record_counts.attendance_edit_requests === 1 && sum.record_counts.hours_log === 2 && sum.record_counts.transactions_service_lead === 2, sum.record_counts)
const { data: sumC } = await admin.client.rpc('user_offboarding_summary', { p_user_id: C.id })
check('C has zero records', sumC?.total_records === 0, sumC?.record_counts)

// role gates
const { error: e1 } = await b.client.rpc('user_offboarding_summary', { p_user_id: A.id })
check('summary refused for a recruiter', !!e1 && /מנהל/.test(e1.message), e1?.message)
const { error: e2 } = await b.client.rpc('reassign_open_deals', { p_from_user: A.id, p_to_user: b.id, p_transaction_ids: [s.tx.P] })
check('reassign refused for a recruiter', !!e2, e2?.message)
const { error: e3 } = await anon().rpc('user_offboarding_summary', { p_user_id: A.id })
check('summary refused for anon', !!e3, e3?.message)
const { error: e4 } = await admin.client.rpc('bhr_revoke_user_sessions', { p_user: A.id })
check('bhr_revoke_user_sessions not callable by an admin JWT (service role only)', !!e4, e4?.message)
const { error: e5 } = await admin.client.rpc('reassign_open_deals', { p_from_user: A.id, p_to_user: b.id, p_transaction_ids: ['00000000-0000-0000-0000-000000000001'] })
check('reassign refuses an id that is not an open deal of A', !!e5 && /עסקה/.test(e5.message), e5?.message)
const { data: tot } = await admin.client.rpc('user_record_totals')
check('user_record_totals: A > 0, C = 0', (tot ?? []).find((r) => r.user_id === A.id)?.total_records > 0 && Number((tot ?? []).find((r) => r.user_id === C.id)?.total_records) === 0)

// delete gate (server-side, direct edge call)
const d1 = await fn('delete-user', admin.token, { user_id: A.id })
check('delete-user A (has records) → 409 + Hebrew message', d1.status === 409 && d1.json?.error === 'למשתמש יש רשומות במערכת — ניתן רק להשבית אותו.', d1)
const d2 = await fn('delete-user', b.token, { user_id: C.id })
check('delete-user by a recruiter → 403', d2.status === 403, d2.status)

// set-user-active gates
const g1 = await fn('set-user-active', admin.token, { user_id: admin.id, active: false })
check('self-deactivation refused (400 self)', g1.status === 400 && g1.json?.code === 'self', g1)
const g2 = await fn('set-user-active', b.token, { user_id: A.id, active: false })
check('set-user-active by a recruiter → 403', g2.status === 403, g2.status)
const g3 = await fn('set-user-active', '', { user_id: A.id, active: false })
check('set-user-active without JWT → 401', g3.status === 401, g3.status)
const inv0 = await fn('invite-user', '', { email: 'test-r54-x@example.com', full_name: 'x', role: 'admin' })
check('invite-user without a JWT → 401 (had no caller check before)', inv0.status === 401, inv0.status)
const inv1 = await fn('invite-user', b.token, { email: 'test-r54-x@example.com', full_name: 'x', role: 'admin' })
check('invite-user by a recruiter → 403', inv1.status === 403, inv1.status)
const inv2 = await fn('invite-user', admin.token, { email: s.users.B.email.toUpperCase(), full_name: 'x', role: 'recruiter' })
check('invite-user of an existing ACTIVE e-mail → 409 user_exists (no second profile)', inv2.status === 409 && inv2.json?.code === 'user_exists', inv2)

// self role escalation closed
const { error: esc } = await b.client.from('profiles').update({ role: 'admin' }).eq('id', b.id)
const { data: brow } = await admin.client.from('profiles').select('role').eq('id', b.id).single()
check('a recruiter cannot change her own role (guard trigger)', !!esc && brow.role === 'recruiter', esc?.message)
const { error: esc2 } = await admin.client.from('profiles').update({ status: 'inactive' }).eq('id', s.users.C.id)
check('status cannot be changed by a direct REST update, even by admin (edge function only)', !!esc2, esc2?.message)

// A's live session, captured BEFORE the deactivation
const a = await signIn('A')
const { data: own } = await a.client.from('attendance_log').select('id')
check('A (active) reads her own attendance', (own ?? []).length === 2)
s.aTokens = { access: a.token, refresh: a.refresh }

// checksums of A's records (must be identical after deactivation)
const cs = await sql(`select
  (select md5(string_agg(t::text, ',' order by id)) from attendance_log t where profile_id='${A.id}') att,
  (select md5(string_agg(t::text, ',' order by id)) from attendance_edit_requests t where profile_id='${A.id}') req,
  (select md5(string_agg(t::text, ',' order by id)) from hours_log t where profile_id='${A.id}') hrs,
  (select md5(string_agg(t::text, ',' order by id)) from billing_events t where transaction_id in ('${s.tx.P}','${s.tx.W}')) ev,
  (select md5(string_agg(t::text, ',' order by id)) from transactions t where id='${s.tx.W}') w`)
s.checksumsBefore = cs.body[0]
saveState(s)
console.log('checksums', JSON.stringify(cs.body[0]))
done()
