// node scripts/r84/seed.mjs create | count | delete — one [TEST-R84] recruiter + one [TEST-R84] time-log client (+ permission).
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const cmd = process.argv[2]
const s = state()
if (cmd === 'create') {
  const email = 'test-r84-recruiter@example.com'
  const password = 'R84-' + Math.random().toString(36).slice(2) + 'Aa1!'
  let { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} recruiter` } })
  if (error && /already/.test(error.message)) {
    const u = (await svc.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === email)
    await svc.auth.admin.updateUserById(u.id, { password }); data = { user: u }; error = null
  }
  if (error) throw new Error(error.message)
  const id = data.user.id
  console.log('profile', (await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${id}', '${TAG} רכזת', '${email}', 'recruiter', true, 'active') on conflict (id) do update set role='recruiter', full_name='${TAG} רכזת', password_set=true, status='active'`)).status)
  const { data: c, error: ce } = await svc.from('clients').insert({ name: `${TAG} לקוח`, status: 'פעיל', time_log_enabled: true }).select('id').single()
  if (ce) throw new Error(ce.message)
  console.log('perm', (await sql(`insert into client_time_log_permissions (client_id, profile_id) values ('${c.id}', '${id}')`)).status)
  saveState({ users: { recruiter: { id, email, password } }, clientId: c.id })
} else if (cmd === 'delete' && s.users) {
  await svc.from('hours_log').delete().eq('profile_id', s.users.recruiter.id)
  await sql(`delete from client_time_log_permissions where profile_id='${s.users.recruiter.id}'`)
  await sql(`delete from profiles where id='${s.users.recruiter.id}'`)
  console.log('user', (await svc.auth.admin.deleteUser(s.users.recruiter.id)).error?.message ?? 'deleted')
  await sql(`delete from clients where name like '${TAG}%'`)
}
const left = await sql(`select (select count(*) from hours_log where client_name like '${TAG}%' or description like '${TAG}%') hours,
  (select count(*) from clients where name like '${TAG}%') clients, (select count(*) from profiles where full_name like '${TAG}%') profiles,
  (select count(*) from auth.users where email like 'test-r84-%') auth_users`)
console.log('remaining', JSON.stringify(left.body))
