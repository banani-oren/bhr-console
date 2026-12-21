// Oren 21/12/2026: deactivate (never delete) michal.sample@banani-hr.com — an invite never accepted (no sign-in since 23/04/2026).
// Same steps as set-user-active (Repair 54): profile inactive + deactivated_at/by, auth ban, revoke sessions. Deals/expenses untouched.
import { svc, sql } from './lib.mjs'
const ID = '085d9a34-48d2-476d-a40c-53f5412c8ee1'
const oren = (await sql(`select id from profiles where email='oren@banani-hr.com'`)).body[0].id
const u = await sql(`update profiles set status='inactive', deactivated_at=now(), deactivated_by='${oren}' where id='${ID}' and email='michal.sample@banani-hr.com' and status='active' returning email`)
const b = await svc.auth.admin.updateUserById(ID, { ban_duration: '876000h' })
const r = await svc.rpc('bhr_revoke_user_sessions', { p_user: ID })
console.log('profile:', u.body?.length ? 'inactive' : JSON.stringify(u.body), '| ban:', b.error ? b.error.message : 'ok', '| sessions revoked:', r.error ? r.error.message : r.data)
console.log(JSON.stringify((await sql(`select p.email, p.role, p.status, p.deactivated_at::date, u.banned_until::date from profiles p join auth.users u on u.id=p.id where p.id='${ID}'`)).body))
console.log('active users now:', JSON.stringify((await sql(`select email, role from profiles where status='active' order by role, email`)).body))
console.log('deals still led by מיכל רוקר:', JSON.stringify((await sql(`select count(*)::int n from transactions where service_lead='מיכל רוקר'`)).body))
