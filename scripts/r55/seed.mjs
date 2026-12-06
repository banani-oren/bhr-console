// node scripts/r55/seed.mjs — throwaway [TEST-R55] users + November 2026 attendance. Service role / Management API (seeding only).
//   admin (admin) · R (recruiter, active, has a bonus model + one deal paid in November) · M (מנהלה, active)
//   N (מנהלה, DEACTIVATED after seeding — the Repair 54 case the link must still serve)
// R, October 2026: every workday reported except 15/10. R and N, November 2026: every workday reported EXCEPT 03/11 + 10/11 (missing), 04/11 open pair (check-in only),
// 05/11 vacation. N also has 01/10/2026 (another month — writes there must be refused).
import { svc, sql, saveState, TAG } from './lib.mjs'
const s = { users: {} }
for (const [key, role] of [['admin', 'admin'], ['R', 'recruiter'], ['M', 'administration'], ['N', 'administration']]) {
  const email = `test-r55-${key.toLowerCase()}@example.com`
  const password = 'R55-' + Math.random().toString(36).slice(2) + 'Aa1!'
  const name = `${TAG} עובד ${key}`
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name, role } })
  if (error) throw new Error(error.message)
  s.users[key] = { id: data.user.id, email, password, name, role }
  const bm = key === 'R' ? `'{"tiers":[{"min":1000,"bonus":700}]}'::jsonb` : 'null'
  const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status, bonus_model) values ('${data.user.id}', '${name}', '${email}', '${role}', true, 'active', ${bm}) on conflict (id) do update set role='${role}', full_name='${name}', password_set=true, status='active', bonus_model=${bm}`)
  console.log(key, role, data.user.id, r.status)
}
const wd = await sql(`select d::date::text d from generate_series('2026-11-01'::date, '2026-11-30'::date, '1 day') d where public.bhr_is_workday(d::date) order by 1`)
const workdays = wd.body.map((x) => x.d)
const rows = []
for (const k of ['R', 'N']) {
  const pid = s.users[k].id
  for (const d of workdays) {
    if (['2026-11-03', '2026-11-10', '2026-11-05'].includes(d)) continue
    rows.push({ profile_id: pid, action: 'check_in', logged_at: `${d}T07:00:00Z`, notes: TAG })
    if (d !== '2026-11-04') rows.push({ profile_id: pid, action: 'check_out', logged_at: `${d}T15:00:00Z`, notes: TAG })
  }
}
// R, October 2026 (C2 at 1024): every workday reported except 15/10
const wdo = await sql(`select d::date::text d from generate_series('2026-10-01'::date, '2026-10-31'::date, '1 day') d where public.bhr_is_workday(d::date) order by 1`)
for (const x of wdo.body) {
  if (x.d === '2026-10-15') continue
  rows.push({ profile_id: s.users.R.id, action: 'check_in', logged_at: `${x.d}T06:00:00Z`, notes: TAG }, { profile_id: s.users.R.id, action: 'check_out', logged_at: `${x.d}T14:00:00Z`, notes: TAG })
}
rows.push({ profile_id: s.users.N.id, action: 'check_in', logged_at: '2026-10-01T06:00:00Z', notes: TAG }, { profile_id: s.users.N.id, action: 'check_out', logged_at: '2026-10-01T14:00:00Z', notes: TAG })
const { error: ae } = await svc.from('attendance_log').insert(rows)
if (ae) throw new Error('att ' + ae.message)
for (const k of ['R', 'N']) {
  const { error } = await svc.from('attendance_absences').insert({ profile_id: s.users[k].id, work_date: '2026-11-05', kind: 'vacation', note: TAG })
  if (error) throw new Error('abs ' + error.message)
}
// R's deal, fully paid in November → counts for R's November bonus
const { data: st } = await svc.from('service_types').select('id').eq('name', 'גיוס').single()
const { data: client, error: ce } = await svc.from('clients').insert({ name: `${TAG} לקוח`, status: 'פעיל', commission_percent: 100 }).select('id').single()
if (ce) throw new Error('client ' + ce.message)
s.client = client.id
const { data: t, error: te } = await svc.from('transactions').insert({
  client_id: client.id, client_name: `${TAG} לקוח`, service_lead: s.users.R.name, position_name: 'משרת בדיקה', candidate_name: 'מועמד בדיקה',
  service_type: 'גיוס', service_type_id: st.id, kind: 'service', needs_approval: false, approved_at: new Date().toISOString(),
  net_invoice_amount: 10000, close_date: '2026-10-15', entry_date: '2026-10-01', work_start_date: '2026-10-20',
  custom_fields: { service_lead: s.users.R.name, position_number: '5501', candidate_number: '1' },
}).select('id').single()
if (te) throw new Error('tx ' + te.message)
s.tx = t.id
const { error: ee } = await svc.from('billing_events').insert({ transaction_id: t.id, event_index: 1, description: `${TAG} 1`, billing_date: '2026-11-01', amount: 10000, status: 'paid', invoice_number: 'R55-1', invoice_date: '2026-11-02', receipt_number: 'R55-R1', payment_date: '2026-11-20' })
if (ee) throw new Error('ev ' + ee.message)
// N leaves: deactivated (Repair 54 status; set with the service role exactly as set-user-active does)
const d = await sql(`update profiles set status='inactive', deactivated_at=now() where id='${s.users.N.id}' returning status`)
console.log('N', JSON.stringify(d.body))
s.workdays = workdays
saveState(s)
console.log('seeded', workdays.length, 'workdays in Nov 2026;', rows.length, 'attendance rows')
