// node scripts/r79/seed.mjs create | entries <n> [month] [year] | wipe-entries | delete | count
// Throwaway [TEST-R79] recruiter + one [TEST-R79] client (time_log_enabled, permission) + N hours rows for that user only.
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const [cmd, a1, a2, a3] = process.argv.slice(2)
const s = state()
const LONG_CLIENT = `${TAG} לקוח עם שם ארוך מאוד בעברית — חברת שירותי משאבי אנוש ופיתוח ארגוני בע"מ`
const LONG_DESC = `${TAG} תיאור ארוך: ראיונות עומק עם שלושה מועמדים לתפקיד מנהל/ת כספים, תיאום ציפיות עם ההנהלה, סיכום ממצאים ושליחת המלצות מפורטות ללקוח`
if (cmd === 'create') {
  const email = 'test-r79-recruiter@example.com'
  const password = 'R79-' + Math.random().toString(36).slice(2) + 'Aa1!'
  let { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} recruiter` } })
  if (error && /already/.test(error.message)) {
    const list = await svc.auth.admin.listUsers({ perPage: 1000 })
    const u = list.data.users.find((x) => x.email === email)
    await svc.auth.admin.updateUserById(u.id, { password })
    data = { user: u }; error = null
  }
  if (error) throw new Error(error.message)
  const id = data.user.id
  let r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${id}', '${TAG} רכזת', '${email}', 'recruiter', true, 'active') on conflict (id) do update set role='recruiter', full_name='${TAG} רכזת', password_set=true, status='active'`)
  console.log('profile', r.status)
  const { data: c, error: ce } = await svc.from('clients').insert({ name: LONG_CLIENT, status: 'פעיל', time_log_enabled: true }).select('id').single()
  if (ce) throw new Error(ce.message)
  r = await sql(`insert into client_time_log_permissions (client_id, profile_id) values ('${c.id}', '${id}')`)
  console.log('perm', r.status)
  saveState({ users: { recruiter: { id, email, password } }, clientId: c.id, clientName: LONG_CLIENT })
  console.log('seeded user', id, 'client', c.id)
} else if (cmd === 'entries') {
  const n = Number(a1)
  const month = Number(a2 ?? 12), year = Number(a3 ?? 2026)
  await svc.from('hours_log').delete().eq('profile_id', s.users.recruiter.id)
  const rows = []
  for (let i = 0; i < n; i++) {
    const day = 1 + (i % 16)
    const long = i % 3 === 0
    rows.push({
      profile_id: s.users.recruiter.id, client_id: s.clientId, client_name: long ? LONG_CLIENT : `${TAG} לקוח ${i + 1}`,
      visit_date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      start_time: '15:00', end_time: '17:30', hours: 2.5, description: long ? LONG_DESC : `${TAG} פגישה ${i + 1}`, month, year,
    })
  }
  if (rows.length) { const { error } = await svc.from('hours_log').insert(rows); if (error) throw new Error(error.message) }
  console.log('entries', n)
} else if (cmd === 'wipe-entries') {
  const { error } = await svc.from('hours_log').delete().eq('profile_id', s.users.recruiter.id); console.log('wiped', error?.message ?? 'ok')
} else if (cmd === 'delete') {
  if (s.users) {
    await svc.from('hours_log').delete().eq('profile_id', s.users.recruiter.id)
    await sql(`delete from client_time_log_permissions where profile_id='${s.users.recruiter.id}'`)
    await sql(`delete from profiles where id='${s.users.recruiter.id}'`)
    const { error } = await svc.auth.admin.deleteUser(s.users.recruiter.id); console.log('user', error?.message ?? 'deleted')
  }
  await sql(`delete from clients where name like '${TAG}%'`)
}
if (cmd === 'delete' || cmd === 'count') {
  const left = await sql(`select (select count(*) from hours_log where client_name like '${TAG}%' or description like '${TAG}%') hours,
    (select count(*) from clients where name like '${TAG}%') clients, (select count(*) from profiles where full_name like '${TAG}%') profiles,
    (select count(*) from auth.users where email like 'test-r79-%') auth_users,
    (select count(*) from client_time_log_permissions p join clients c on c.id=p.client_id where c.name like '${TAG}%') perms,
    (select count(*) from audit_log where changes::text like '%${TAG}%' or row_label like '%${TAG}%') audit_rows_append_only`)
  console.log('remaining', JSON.stringify(left.body))
}
