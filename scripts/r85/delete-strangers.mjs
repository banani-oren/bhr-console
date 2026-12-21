// Repair 85b (Oren 21/12/2026): hard-delete the two open-sign-up logins — only if they own NO rows (re-checked here).
// Audit logs (public.audit_log, auth.audit_log_entries) are never touched; audit_log has no FK to profiles.
import { readFileSync } from 'node:fs'
import { svc, sql } from './lib.mjs'
const IDS = ['aa163177-f8c5-423e-994c-f05b7bea5f6c', '62d76622-8b05-4771-a824-f9d4e58eac2c']
const scan = (await sql(readFileSync(`${process.env.TEMP}/scan.sql`, 'utf8'))).body[0]
console.log('owned rows (', scan.scanned_columns, 'columns ):', JSON.stringify(scan.hits))
if (scan.hits.length) { console.log('OWNS ROWS — kept deactivated, nothing deleted'); process.exit(1) }
const auditBefore = (await sql(`select (select count(*) from audit_log) app, (select count(*) from auth.audit_log_entries) auth`)).body[0]
for (const id of IDS) {
  const p = await sql(`delete from profiles where id='${id}' and status='inactive' and role='recruiter' and email like 'audreybrandman%' returning email`)
  const u = await svc.auth.admin.deleteUser(id)
  console.log(id.slice(0, 8), 'profile:', p.body?.[0]?.email ? 'deleted' : JSON.stringify(p.body), '| auth:', u.error ? u.error.message : 'deleted')
}
const after = (await sql(`select (select count(*) from auth.users where email like 'audreybrandman%') users, (select count(*) from profiles where email like 'audreybrandman%') profiles, (select count(*) from auth.identities where user_id in ('${IDS.join("','")}')) identities, (select count(*) from audit_log) app_audit, (select count(*) from auth.audit_log_entries) auth_audit`)).body[0]
console.log('after:', JSON.stringify(after), '| audit before:', JSON.stringify(auditBefore))
