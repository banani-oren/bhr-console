// node scripts/r54/seed.mjs — throwaway [TEST-R54] users + data. Service role / Management API (seeding only). No e-mail.
//   admin (admin), A (recruiter, leaving), B (recruiter, new lead), C (recruiter, zero records → deletable)
// A holds: 2 attendance entries (+1 pending edit request), 2 hours_log rows (1 unbilled), a time-log permission,
//   deal P = open placement (no close_date, one pending event), deal W = closed, one paid + one billed (unpaid) event.
import { svc, sql, saveState, TAG, todayJ } from './lib.mjs'
const s = { users: {}, tx: {} }
for (const [key, role] of [['admin', 'admin'], ['A', 'recruiter'], ['B', 'recruiter'], ['C', 'recruiter']]) {
  const email = `test-r54-${key.toLowerCase()}@example.com`
  const password = 'R54-' + Math.random().toString(36).slice(2) + 'Aa1!'
  const name = `${TAG} עובד ${key}`
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name, role } })
  if (error) throw new Error(error.message)
  s.users[key] = { id: data.user.id, email, password, name, role }
  const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${name}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${name}', password_set=true, status='active'`)
  console.log(key, role, data.user.id, r.status)
}
const A = s.users.A
const { data: st } = await svc.from('service_types').select('id, name').eq('name', 'גיוס').single()
const { data: client, error: ce } = await svc.from('clients').insert({ name: `${TAG} לקוח`, status: 'פעיל', time_log_enabled: true, hourly_rate: 200, commission_percent: 100 }).select('id').single()
if (ce) throw new Error('client ' + ce.message)
s.client = client.id
await svc.from('client_time_log_permissions').insert({ client_id: client.id, profile_id: A.id })

const deal = async (tag, extra, events) => {
  const { data: t, error } = await svc.from('transactions').insert({
    client_id: client.id, client_name: `${TAG} לקוח`, service_lead: A.name, position_name: `משרה ${tag}`, candidate_name: `מועמד ${tag}`,
    service_type: 'גיוס', service_type_id: st.id, kind: 'service', needs_approval: false, approved_at: new Date().toISOString(),
    custom_fields: { service_lead: A.name, position_number: `54${tag === 'P' ? 1 : 2}`, candidate_number: '1' }, ...extra,
  }).select('id').single()
  if (error) throw new Error('tx ' + tag + ' ' + error.message)
  const rows = events.map((e, i) => ({ transaction_id: t.id, event_index: i + 1, description: `${TAG} ${tag}-${i + 1}`, billing_date: '2026-11-01', ...e }))
  const { error: e2 } = await svc.from('billing_events').insert(rows)
  if (e2) throw new Error('ev ' + tag + ' ' + e2.message)
  s.tx[tag] = t.id
}
await deal('P', { net_invoice_amount: 30000, close_date: null, entry_date: '2026-11-15' }, [{ amount: 9000, status: 'pending', billing_date: '2027-01-15' }])
await deal('W', { net_invoice_amount: 15000, close_date: '2026-11-01', entry_date: '2026-10-01', work_start_date: '2026-11-10' },
  [{ amount: 3000, status: 'paid', invoice_number: 'R54-1', invoice_date: '2026-11-02', receipt_number: 'R54-R1', payment_date: '2026-11-20' },
   { amount: 12000, status: 'billed', invoice_number: 'R54-2', invoice_date: '2026-11-25' }])

// attendance (current month, 1st) + a pending edit request
const day = todayJ().slice(0, 8) + '01'
const { data: att, error: ae } = await svc.from('attendance_log').insert([
  { profile_id: A.id, action: 'check_in', logged_at: `${day}T07:00:00Z`, notes: `${TAG}` },
  { profile_id: A.id, action: 'check_out', logged_at: `${day}T15:00:00Z`, notes: `${TAG}` },
]).select('id')
if (ae) throw new Error('att ' + ae.message)
const { error: re } = await svc.from('attendance_edit_requests').insert({ attendance_log_id: att[1].id, profile_id: A.id, proposed_logged_at: `${day}T15:30:00Z`, reason: `${TAG} תיקון` })
if (re) throw new Error('req ' + re.message)

// hours: one billed (to deal W), one unbilled
const { error: he } = await svc.from('hours_log').insert([
  { profile_id: A.id, client_id: client.id, client_name: `${TAG} לקוח`, visit_date: day, hours: 3, description: `${TAG} billed`, billed_transaction_id: s.tx.W, month: +day.slice(5, 7), year: +day.slice(0, 4) },
  { profile_id: A.id, client_id: client.id, client_name: `${TAG} לקוח`, visit_date: day, hours: 2.5, description: `${TAG} unbilled`, month: +day.slice(5, 7), year: +day.slice(0, 4) },
])
if (he) throw new Error('hours ' + he.message)
saveState(s)
console.log('seeded', JSON.stringify({ tx: s.tx, client: s.client }))
