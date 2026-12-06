// node scripts/r52/cleanup.mjs — removes every [TEST-R52] account + row and verifies 0 remain. audit_log is append-only (reported, not deleted).
import { sql, state, env, URL_, TAG } from './lib.mjs'
const s = state()
const ids = Object.values(s.users ?? {}).map((u) => `'${u.id}'`).join(',') || `'00000000-0000-0000-0000-000000000000'`
await sql(`delete from attendance_month_approvals where profile_id in (${ids})`)
await sql(`delete from attendance_absences where profile_id in (${ids})`)
await sql(`delete from attendance_log where profile_id in (${ids})`)
await sql(`delete from profiles where id in (${ids})`)
for (const u of Object.values(s.users ?? {})) {
  const x = await fetch(`${URL_}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })
  console.log('delete user', u.email, x.status)
}
const left = await sql(`select
  (select count(*) from profiles where full_name like '${TAG}%' or id in (${ids})) profiles,
  (select count(*) from auth.users where email like 'test-r52-%') auth_users,
  (select count(*) from attendance_log where profile_id in (${ids})) attendance_log,
  (select count(*) from attendance_absences where profile_id in (${ids})) absences,
  (select count(*) from attendance_month_approvals where profile_id in (${ids})) approvals,
  (select count(*) from attendance_absences) absences_total,
  (select count(*) from attendance_month_approvals) approvals_total,
  (select count(*) from audit_log where parent_id in (${ids}) or row_label like '%${TAG}%') audit_rows_append_only,
  (select count(*) from audit_log where table_name in ('attendance_absences','attendance_month_approvals')) audit_rows_new_tables`)
console.log('remaining', JSON.stringify(left.body))
