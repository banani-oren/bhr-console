// Repair 85b: with public sign-up OFF an admin invite still creates the login; the trigger ignores a metadata role.
// Same call as invite-user step 1 (generateLink type invite — creates the user, sends NO e-mail). [TEST-R85B] only; deleted at the end.
import { svc, sql } from './lib.mjs'
const email = 'test-r85b-invite@example.com'
const { data, error } = await svc.auth.admin.generateLink({ type: 'invite', email, options: { data: { full_name: '[TEST-R85B] invite', role: 'admin' }, redirectTo: 'https://app.banani-hr.com/set-password' } })
console.log('invite with sign-up off:', error ? 'FAIL ' + error.message : 'ok')
if (data?.user) {
  const id = data.user.id
  console.log('trigger row (asked for admin):', JSON.stringify((await sql(`select role, status from profiles where id='${id}'`)).body))
  // invite-user step 2 (as deployed, v18): upsert role + status active
  await svc.from('profiles').upsert({ id, full_name: '[TEST-R85B] invite', email, role: 'administration', password_set: false, status: 'active' }, { onConflict: 'id' })
  console.log('after invite-user upsert:', JSON.stringify((await sql(`select role, status from profiles where id='${id}'`)).body))
  await sql(`delete from profiles where id='${id}'`)
  const d = await svc.auth.admin.deleteUser(id)
  console.log('cleanup:', d.error ? d.error.message : 'deleted', JSON.stringify((await sql(`select count(*) n from auth.users where email like 'test-r85b-%'`)).body))
}
