// node scripts/r77/seed.mjs create|delete — ONE throwaway [TEST-R77] admin user for the live UI QA (reads only; the
// guarded browser blocks every write). delete removes it and proves 0 left.
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const cmd = process.argv[2]
const email = 'test-r77-admin@example.com'
if (cmd === 'create') {
  const password = 'R77-' + Math.random().toString(36).slice(2) + 'Aa1!'
  let { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} admin` } })
  if (error && /already/.test(error.message)) {
    const u = (await svc.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === email)
    await svc.auth.admin.updateUserById(u.id, { password }); data = { user: u }; error = null
  }
  if (error) throw new Error(error.message)
  const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} admin', '${email}', 'admin', true, 'active') on conflict (id) do update set role='admin', full_name='${TAG} admin', password_set=true, status='active'`)
  saveState({ users: { admin: { id: data.user.id, email, password } } })
  console.log('admin', data.user.id, r.status)
} else if (cmd === 'delete') {
  for (const u of Object.values(state().users ?? {})) {
    await sql(`delete from profiles where id='${u.id}'`)
    const { error } = await svc.auth.admin.deleteUser(u.id)
    console.log('deleted', u.email, error?.message ?? 'ok')
  }
  const left = await sql(`select (select count(*) from profiles where full_name like '${TAG}%') pr, (select count(*) from auth.users where email like 'test-r77-%') au,
    (select count(*) from cashflow_expenses where name like '${TAG}%') ex`)
  console.log('LEFT', JSON.stringify(left.body))
}
