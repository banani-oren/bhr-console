// node scripts/r65/seed.mjs create|delete — throwaway [TEST-R65] users (admin · מנהלה · recruiter). No business data.
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const cmd = process.argv[2]
if (cmd === 'create') {
  const s = { users: {} }
  for (const role of ['admin', 'administration', 'recruiter']) {
    const email = `test-r65-${role}@example.com`
    const password = 'R65-' + Math.random().toString(36).slice(2) + 'Aa1!'
    let { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
    if (error && /already/.test(error.message)) {
      const list = await svc.auth.admin.listUsers({ perPage: 1000 })
      const u = list.data.users.find((x) => x.email === email)
      await svc.auth.admin.updateUserById(u.id, { password })
      data = { user: u }; error = null
    }
    if (error) throw new Error(error.message)
    s.users[role] = { id: data.user.id, email, password }
    const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${TAG} ${role}', password_set=true, status='active'`)
    console.log(role, data.user.id, r.status)
  }
  saveState(s)
} else if (cmd === 'delete') {
  const s = state()
  for (const u of Object.values(s.users ?? {})) {
    await sql(`delete from profiles where id='${u.id}'`)
    const { error } = await svc.auth.admin.deleteUser(u.id)
    console.log('deleted', u.email, error?.message ?? 'ok')
  }
}
