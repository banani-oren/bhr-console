// node seed.mjs create|delete — throwaway [TEST-R59] admin + client. No Paperless, no e-mail.
import { svc, sql, state, saveState, TAG } from './lib.mjs'
if (process.argv[2] === 'create') {
  const email = 'test-r59-admin@example.com', password = 'R59-' + Math.random().toString(36).slice(2) + 'Aa1!'
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} admin` } })
  if (error) throw new Error(error.message)
  await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} admin', '${email}', 'admin', true, 'active') on conflict (id) do update set role='admin', password_set=true`)
  const c = await svc.from('clients').insert({ name: `${TAG} לקוח`, status: 'פעיל', commission_percent: 15, warranty_days: 90, payment_terms: 'שוטף+30', payment_split_json: [{ percent: 30, days: 0 }, { percent: 70, days: 90 }] }).select('id').single()
  if (c.error) throw new Error(c.error.message)
  saveState({ users: { admin: { id: data.user.id, email, password } }, clientId: c.data.id }); console.log('seeded', c.data.id)
} else {
  const s = state()
  await sql(`update billing_events set paperless_issue_status = null, paperless_receipt_status = null where transaction_id in (select id from transactions where client_name like '${TAG}%')`)
  await sql(`delete from transactions where client_name like '${TAG}%'`)
  await sql(`delete from clients where name like '${TAG}%'`)
  if (s.users?.admin) { await sql(`delete from profiles where id='${s.users.admin.id}'`); await svc.auth.admin.deleteUser(s.users.admin.id) }
  const left = await sql(`select (select count(*) from transactions where client_name like '${TAG}%') deals,(select count(*) from billing_events where description like '${TAG}%') events,(select count(*) from clients where name like '${TAG}%') clients,(select count(*) from profiles where full_name like '${TAG}%') profiles,(select count(*) from auth.users where email like 'test-r59-%') users`)
  console.log('remaining', JSON.stringify(left.body))
}
