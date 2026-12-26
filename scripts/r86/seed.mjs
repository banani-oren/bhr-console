// node scripts/r86/seed.mjs create|delete — throwaway [TEST-R86] users (admin, recruiter, administration) for the QA.
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const cmd = process.argv[2]
const ROLES = ['admin', 'admin2', 'recruiter', 'administration'] // admin2: its own saved view, so the two widths can run side by side
if (cmd === 'create') {
  const users = {}
  for (const role of ROLES) {
    const email = `test-r86-${role}@example.com`
    const password = 'R86-' + Math.random().toString(36).slice(2) + 'Aa1!'
    let { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
    if (error && /already/.test(error.message)) {
      const u = (await svc.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === email)
      await svc.auth.admin.updateUserById(u.id, { password }); data = { user: u }; error = null
    }
    if (error) throw new Error(error.message)
    const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role.replace('2', '')}', true, 'active') on conflict (id) do update set role='${role.replace('2', '')}', full_name='${TAG} ${role}', password_set=true, status='active'`)
    users[role] = { id: data.user.id, email, password }
    console.log(role, data.user.id, r.status)
  }
  saveState({ ...state(), users })
} else if (cmd === 'delete') {
  for (const u of Object.values(state().users ?? {})) {
    await sql(`delete from profiles where id='${u.id}'`)
    const { error } = await svc.auth.admin.deleteUser(u.id)
    console.log('deleted', u.email, error?.message ?? 'ok')
  }
  const left = await sql(`select (select count(*) from profiles where full_name like '${TAG}%') pr, (select count(*) from auth.users where email like 'test-r86-%') au, (select count(*) from entry_check_runs where created_by is not null and created_by not in (select id from profiles)) orphan_runs, (select count(*) from recon_rule_approvals where approved_by is not null and approved_by not in (select id from profiles)) orphan_appr`)
  console.log('LEFT', JSON.stringify(left.body))
}
