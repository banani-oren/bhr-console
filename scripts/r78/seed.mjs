// node scripts/r78/seed.mjs create|delete — throwaway [TEST-R78] users (admin, recruiter, administration) for the QA, and
// (create-report / delete) ONE synthetic [TEST-R78] parse-error report for tax year 2025 (the parse-failure state).
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const cmd = process.argv[2]
const ROLES = ['admin', 'recruiter', 'administration']
if (cmd === 'create') {
  const users = {}
  for (const role of ROLES) {
    const email = `test-r78-${role}@example.com`
    const password = 'R78-' + Math.random().toString(36).slice(2) + 'Aa1!'
    let { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
    if (error && /already/.test(error.message)) {
      const u = (await svc.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === email)
      await svc.auth.admin.updateUserById(u.id, { password }); data = { user: u }; error = null
    }
    if (error) throw new Error(error.message)
    const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${TAG} ${role}', password_set=true, status='active'`)
    users[role] = { id: data.user.id, email, password }
    console.log(role, data.user.id, r.status)
  }
  saveState({ ...state(), users })
} else if (cmd === 'create-report') {
  const r = await sql(`insert into idit_pnl_reports (tax_year, as_of, received_at, message_id, attachment_name, subject, from_address, status, error, parser_version)
    values (2025, '2025-12-10', now(), '${TAG}-msg', '${TAG} דוח רווח והפסד.pdf', '${TAG} synthetic', 'qa@example.com', 'parse_error', 'לא ניתן לקרוא את הקובץ (${TAG})', 1) returning id`)
  console.log('report', JSON.stringify(r.body))
} else if (cmd === 'delete') {
  await sql(`delete from idit_pnl_reports where subject like '${TAG}%' or message_id like '${TAG}%'`)
  for (const u of Object.values(state().users ?? {})) {
    await sql(`delete from profiles where id='${u.id}'`)
    const { error } = await svc.auth.admin.deleteUser(u.id)
    console.log('deleted', u.email, error?.message ?? 'ok')
  }
  const left = await sql(`select (select count(*) from profiles where full_name like '${TAG}%') pr, (select count(*) from auth.users where email like 'test-r78-%') au,
    (select count(*) from idit_pnl_reports where subject like '${TAG}%' or message_id like '${TAG}%') rep, (select count(*) from pnl_syncs where created_by not in (select id from profiles) and trigger = 'manual') orphan_runs`)
  console.log('LEFT', JSON.stringify(left.body))
}
