// node seed.mjs create|delete — throwaway [TEST-R46] users + clients (linked to קסטרו's card for PREVIEW only; unlinked twin).
import { svc, sql, state, saveState, TAG, URL_, env } from './lib.mjs'
const cmd = process.argv[2]
if (cmd === 'create') {
  const s = { users: {} }
  for (const role of ['admin', 'administration', 'recruiter']) {
    const email = `test-r46-${role}@example.com`
    const password = 'R46-' + Math.random().toString(36).slice(2) + 'Aa1!'
    const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
    if (error) throw new Error(error.message)
    s.users[role] = { id: data.user.id, email, password }
    const r = await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', full_name='${TAG} ${role}', password_set=true`)
    console.log(role, data.user.id, r.status)
  }
  const mk = async (name, linked, pid = 'ow2rm6a9yg') => {
    const { data, error } = await svc.from('clients').insert({
      name, company_id: '513921429', status: 'פעיל', email: 'test-r46-client@example.com, TEST-R46-client@example.com; second-r46@example.com', contact_name: `${TAG} דנה כהן`, commission_percent: 15, warranty_days: 90, payment_terms: 'שוטף+30',
      payment_split_json: [{ percent: 30, days: 0 }, { percent: 70, days: 90 }],
      ...(linked ? { paperless_client_id: pid, paperless_client_name: pid === 'ow2rm6a9yg' ? 'קסטרו (TEST-R46 preview only)' : 'כרטיס מדומה (TEST-R46)', paperless_linked_at: new Date().toISOString(), paperless_link_source: 'manual' } : {}),
    }).select('id').single()
    if (error) throw new Error(error.message)
    return data.id
  }
  s.clientId = await mk(`${TAG} לקוח`, true)
  s.fakeClientId = await mk(`${TAG} לקוח כרטיס מדומה`, true, 'r45fakeid0')
  s.unlinkedClientId = await mk(`${TAG} לקוח לא מקושר`, false)
  saveState(s); console.log('seeded', s.clientId, s.unlinkedClientId)
}
