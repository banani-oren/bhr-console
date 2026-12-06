// node scripts/r53/cleanup.mjs — removes every [TEST-R53] account, deal and row; verifies 0 remain. audit_log is append-only (reported, not deleted).
import { sql, state, env, URL_, TAG } from './lib.mjs'
const s = state()
const ids = Object.values(s.users ?? {}).map((u) => `'${u.id}'`).join(',') || `'00000000-0000-0000-0000-000000000000'`
const txs = `(select id from transactions where client_name like '${TAG}%')`
for (const q of [
  `delete from billing_events where transaction_id in ${txs}`,
  `delete from transactions where client_name like '${TAG}%'`,
  `delete from attendance_month_approvals where profile_id in (${ids})`,
  `delete from attendance_absences where profile_id in (${ids})`,
  `delete from attendance_log where profile_id in (${ids})`,
  `delete from profiles where id in (${ids})`,
]) { const r = await sql(q); if (r.status >= 300) console.log('ERR', q, JSON.stringify(r.body)) }
for (const u of Object.values(s.users ?? {})) {
  const x = await fetch(`${URL_}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })
  console.log('delete user', u.email, x.status)
}
const left = await sql(`select
  (select count(*) from profiles where full_name like '${TAG}%' or id in (${ids})) profiles,
  (select count(*) from auth.users where email like 'test-r53-%') auth_users,
  (select count(*) from transactions where client_name like '${TAG}%') transactions,
  (select count(*) from billing_events where description like '${TAG}%') billing_events,
  (select count(*) from attendance_log where profile_id in (${ids})) attendance_log,
  (select count(*) from attendance_absences where profile_id in (${ids})) absences,
  (select count(*) from attendance_month_approvals where profile_id in (${ids})) approvals,
  (select count(*) from audit_log where parent_id in (${ids}) or row_label like '%${TAG}%') audit_rows_append_only`)
console.log('remaining', JSON.stringify(left.body))
