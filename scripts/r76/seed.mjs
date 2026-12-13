// node scripts/r76/seed.mjs create|delete — throwaway [TEST-R76] users (admin · מנהלה · recruiter) + two [TEST-R76] clients:
//   A = advance client (contguard terms: fixed ₪5,000, 120%, warranty 45, split 30/0 · 70/45, a FAKE Paperless id so the
//       eligibility can pass — the QA browser can never reach any edge function, so nothing is ever sent to Paperless)
//   B = placement client without an advance. delete = every [TEST-R76] deal/event/client/user, then proves 0 left.
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const cmd = process.argv[2]
const q = (s) => s.replace(/'/g, "''")
if (cmd === 'create') {
  const s = { users: {} }
  for (const role of ['admin', 'administration', 'recruiter']) {
    const email = `test-r76-${role}@example.com`
    const password = 'R76-' + Math.random().toString(36).slice(2) + 'Aa1!'
    let { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
    if (error && /already/.test(error.message)) {
      const list = await svc.auth.admin.listUsers({ perPage: 1000 })
      const u = list.data.users.find((x) => x.email === email)
      await svc.auth.admin.updateUserById(u.id, { password })
      data = { user: u }; error = null
    }
    if (error) throw new Error(error.message)
    s.users[role] = { id: data.user.id, email, password, name: `${TAG} ${role}` }
    const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${TAG} ${role}', password_set=true, status='active'`)
    console.log(role, data.user.id, r.status)
  }
  const r = await sql(`insert into clients (name, company_id, status, commission_percent, warranty_days, payment_terms, advance_type, advance_amount, payment_split_json, paperless_client_id, paperless_client_name)
    values ('${q(TAG)} לקוח מקדמה', '976000001', 'פעיל', 120, 45, 'שוטף+0', 'fixed', 5000, '[{"days":0,"percent":30},{"days":45,"percent":70}]', 'TEST-R76-NOT-REAL', '${q(TAG)} לא אמיתי'),
           ('${q(TAG)} לקוח השמה', '976000002', 'פעיל', 100, 60, 'שוטף+30', null, null, '[{"days":0,"percent":30},{"days":60,"percent":70}]', 'TEST-R76-NOT-REAL-B', '${q(TAG)} לא אמיתי ב')
    returning id, name`)
  if (r.status >= 300) throw new Error(JSON.stringify(r.body))
  s.clients = { A: r.body[0].id, B: r.body[1].id }
  console.log('clients', JSON.stringify(r.body))
  saveState(s)
} else if (cmd === 'delete') {
  const s = state()
  const like = `'${q(TAG)}%'`
  const r = await sql(`begin;
    delete from billing_events where transaction_id in (select id from transactions where client_name like ${like} or position_name like ${like});
    delete from transactions where client_name like ${like} or position_name like ${like};
    delete from clients where name like ${like};
    commit;`)
  console.log('data', r.status, JSON.stringify(r.body).slice(0, 200))
  for (const u of Object.values(s.users ?? {})) {
    await sql(`delete from profiles where id='${u.id}'`)
    const { error } = await svc.auth.admin.deleteUser(u.id)
    console.log('deleted', u.email, error?.message ?? 'ok')
  }
  const left = await sql(`select (select count(*) from transactions where client_name like ${like} or position_name like ${like}) tx,
    (select count(*) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name like ${like}) ev,
    (select count(*) from clients where name like ${like}) cl, (select count(*) from profiles where full_name like ${like}) pr,
    (select count(*) from auth.users where email like 'test-r76-%') au`)
  console.log('LEFT', JSON.stringify(left.body))
}
