// node scripts/r51/seed.mjs create — throwaway [TEST-R51] users (admin / administration / recruiter) + two clients. No Paperless, no e-mail.
import { svc, sql, saveState, TAG } from './lib.mjs'
const s = { users: {} }
for (const role of ['admin', 'administration', 'recruiter']) {
  const email = `test-r51-${role}@example.com`
  const password = 'R51-' + Math.random().toString(36).slice(2) + 'Aa1!'
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
  if (error) throw new Error(error.message)
  s.users[role] = { id: data.user.id, email, password }
  const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${TAG} ${role}', password_set=true`)
  console.log(role, data.user.id, r.status)
}
const mk = async (name, email) => {
  const { data, error } = await svc.from('clients').insert({
    name, company_id: '513921429', status: 'פעיל', email, contact_name: `${TAG} דנה כהן`, commission_percent: 15, warranty_days: 90, payment_terms: 'שוטף+30',
    payment_split_json: [{ percent: 30, days: 0 }, { percent: 70, days: 90 }],
    paperless_client_id: 'r51fakecard', paperless_client_name: 'כרטיס מדומה (TEST-R51)', paperless_linked_at: new Date().toISOString(), paperless_link_source: 'manual',
  }).select('id').single()
  if (error) throw new Error(error.message)
  return data.id
}
s.clientId = await mk(`${TAG} לקוח א`, 'test-r51-client@example.com, TEST-R51-client@example.com; second-r51@example.com')
s.otherClientId = await mk(`${TAG} לקוח ב`, 'test-r51-other@example.com')
saveState(s)
console.log('seeded', s.clientId, s.otherClientId)
