// node scripts/r53/seed.mjs — throwaway [TEST-R53] users + deals. Service role (seeding only). No e-mail.
//   admin, administration, recruiter "ui" (bonus model, deals), recruiter "nomodel" (no bonus model, no deals).
// Deals of "ui" (client_name starts with [TEST-R53] so checksums can exclude them):
//   A  fully paid in November 2026 (two payments, last 20/11) ₪20,000 → counts in November
//   B  partly paid (advance paid 10/11, second event billed, open)     → counts nowhere
//   C  fully paid in October 2026 (15/10)                ₪8,000       → counts in October
//   D  fully paid in the current month (02/12)           ₪5,000       → counts in December ("עד כה")
// November attendance for "ui": every workday reported except 15/11 and 19/11 (C2 reason test).
import { svc, sql, saveState, TAG, at } from './lib.mjs'
const s = { users: {}, tx: [] }
const TIERS = [{ min: 10000, bonus: 1000 }, { min: 25000, bonus: 2500 }]
for (const [key, role] of [['admin', 'admin'], ['administration', 'administration'], ['ui', 'recruiter'], ['nomodel', 'recruiter']]) {
  const email = `test-r53-${key}@example.com`
  const password = 'R53-' + Math.random().toString(36).slice(2) + 'Aa1!'
  const name = key === 'ui' ? `${TAG} נועה בדיקה עם שם ארוך מאוד לבדיקת חפיפה` : `${TAG} ${key}`
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } })
  if (error) throw new Error(error.message)
  s.users[key] = { id: data.user.id, email, password, name }
  const bm = key === 'ui' ? `'${JSON.stringify({ type: 'tiers', filter: { field: 'service_lead', contains: name }, tiers: TIERS })}'::jsonb` : 'null'
  const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status, bonus_model) values ('${data.user.id}', '${name}', '${email}', '${role}', true, 'active', ${bm}) on conflict (id) do update set role='${role}', full_name='${name}', password_set=true, bonus_model=${bm}`)
  console.log(key, role, data.user.id, r.status)
}
const lead = s.users.ui.name
const deal = async (tag, net, posNum, events) => {
  const { data: t, error } = await svc.from('transactions').insert({
    client_name: `${TAG} לקוח ${tag}`, service_lead: lead, position_name: `משרת בדיקה ${tag}`, candidate_name: `מועמד ${tag}`,
    net_invoice_amount: net, custom_fields: { position_number: posNum, net_invoice_amount: net }, kind: 'service', needs_approval: false,
    close_date: '2026-10-01',
  }).select('id').single()
  if (error) throw new Error('tx ' + tag + ' ' + error.message)
  const rows = events.map((e, i) => ({ transaction_id: t.id, event_index: i + 1, amount: e.amount, status: e.status, payment_date: e.paid ?? null, billing_date: e.billing ?? '2026-10-01', invoice_date: e.invoice ?? null, description: `${TAG} ${tag}-${i + 1}` }))
  const { error: e2 } = await svc.from('billing_events').insert(rows)
  if (e2) throw new Error('ev ' + tag + ' ' + e2.message)
  s.tx.push({ tag, id: t.id })
}
await deal('A', 20000, '5301', [{ amount: 6000, status: 'paid', paid: '2026-11-03' }, { amount: 14000, status: 'paid', paid: '2026-11-20' }])
await deal('B', 15000, '5302', [{ amount: 4500, status: 'paid', paid: '2026-11-10' }, { amount: 10500, status: 'billed', invoice: '2026-11-25' }])
await deal('C', 8000, '5303', [{ amount: 8000, status: 'paid', paid: '2026-10-15' }])
await deal('D', 5000, '5304', [{ amount: 5000, status: 'paid', paid: '2026-12-02' }])

// November attendance for "ui"
const pid = s.users.ui.id
const rows = []
const pair = (d, a, b, note) => { rows.push({ profile_id: pid, action: 'check_in', logged_at: at(d, a) }, { profile_id: pid, action: 'check_out', logged_at: at(d, b), notes: note ?? null }) }
for (let day = 1; day <= 30; day++) {
  const d = `2026-11-${String(day).padStart(2, '0')}`
  const dow = new Date(d + 'T12:00:00Z').getUTCDay()
  if (dow >= 5 || d === '2026-11-15' || d === '2026-11-19') continue
  pair(d, '09:00', '17:30')
}
// a few October + December days too (two-month range)
for (const d of ['2026-10-29', '2026-12-01', '2026-12-02']) pair(d, '09:00', '17:00')
const { error } = await svc.from('attendance_log').insert(rows)
console.log('attendance rows', rows.length, error?.message ?? 'ok')
saveState(s)
console.log('deals', s.tx.map((t) => t.tag + ':' + t.id).join(' '))
