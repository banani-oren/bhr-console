// node seed.mjs — throwaway [TEST-R75] admin user (+ a mock Outlook connection row for it) and two TEST clients.
import { randomBytes } from 'node:crypto'
import { svc, sql, saveState, TAG, handlers } from './lib.mjs'
const M = await handlers()
const s = { users: {} }
for (const role of ['admin', 'administration']) {
  const email = `test-r75-${role}@example.com`
  const password = 'R75-' + Math.random().toString(36).slice(2) + 'Aa1!'
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
  if (error) throw new Error(error.message)
  s.users[role] = { id: data.user.id, email, password }
  const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${TAG} ${role}', password_set=true`)
  console.log(role, data.user.id, r.status)
}
// A mock Outlook connection for the TEST admin: the token is encrypted with a QA-only key, so the DEPLOYED function cannot use it.
s.enc = randomBytes(32).toString('base64')
await svc.from('ms_mail_connections').insert({ profile_id: s.users.admin.id, ms_upn: 'oren@banani-hr.com', refresh_token_enc: await M.encryptText(s.enc, 'RT'), last_error: null })
const mk = async (name, email) => {
  const { data, error } = await svc.from('clients').insert({
    name, company_id: '513921429', status: 'פעיל', email, contact_name: `${TAG} דנה`, commission_percent: 15, warranty_days: 90, payment_terms: 'שוטף+30',
    payment_split_json: [{ percent: 100, days: 0 }],
  }).select('id').single()
  if (error) throw new Error(error.message)
  return data.id
}
s.cardA = 'test-r75-a@example.com, TEST-R75-b@example.com'
s.clientId = await mk(`${TAG} לקוח`, s.cardA)
s.otherClientId = await mk(`${TAG} לקוח אחר`, 'test-r75-other@example.com')
saveState(s)
console.log('seeded', s.clientId, s.otherClientId)
