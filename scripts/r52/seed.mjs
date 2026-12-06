// node scripts/r52/seed.mjs — throwaway [TEST-R52] users: admin, administration, recruiter, recruiter2 (UI). No e-mail.
import { svc, sql, saveState, TAG } from './lib.mjs'
const s = { users: {} }
for (const [key, role] of [['admin', 'admin'], ['administration', 'administration'], ['recruiter', 'recruiter'], ['ui', 'recruiter']]) {
  const email = `test-r52-${key}@example.com`
  const password = 'R52-' + Math.random().toString(36).slice(2) + 'Aa1!'
  const name = key === 'ui' ? `${TAG} נועה בדיקה` : `${TAG} ${key}`
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } })
  if (error) throw new Error(error.message)
  s.users[key] = { id: data.user.id, email, password, name }
  const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${name}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${name}', password_set=true`)
  console.log(key, role, data.user.id, r.status)
}
saveState(s)
