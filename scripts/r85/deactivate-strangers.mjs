// Repair 85b (Oren approved 21/12/2026): deactivate — never delete — the two logins created through the open public sign-up.
// Same steps as set-user-active (Repair 54): profile inactive + deactivated_at/by, auth ban, revoke sessions.
import { svc, sql } from './lib.mjs'
const IDS = ['aa163177-f8c5-423e-994c-f05b7bea5f6c', '62d76622-8b05-4771-a824-f9d4e58eac2c']
const oren = (await sql(`select id from profiles where email='oren@banani-hr.com'`)).body[0].id
for (const id of IDS) {
  const u = await sql(`update profiles set status='inactive', deactivated_at=now(), deactivated_by='${oren}' where id='${id}' and status='active' returning email`)
  const b = await svc.auth.admin.updateUserById(id, { ban_duration: '876000h' })
  const r = await svc.rpc('bhr_revoke_user_sessions', { p_user: id })
  console.log(id.slice(0, 8), 'profile:', u.body?.length ? 'inactive' : 'unchanged', '| ban:', b.error ? b.error.message : 'ok', '| sessions revoked:', r.error ? r.error.message : r.data)
}
console.log(JSON.stringify((await sql(`select u.email, p.role, p.status, p.deactivated_at::date, u.banned_until::date banned_until from auth.users u join profiles p on p.id=u.id where u.id in ('${IDS.join("','")}')`)).body))
