// Repair 53 QA — checksums of the REAL (non-[TEST-R53]) data: node scripts/r52/checksums.mjs before|after
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const T = '[TEST-R53]'
const file = (process.env.TEMP ?? '.') + '/r53-checksums.json'
const real = `(select id from profiles where full_name not like '${T}%')`
const q = `select
 (select count(*) || ':' || coalesce(md5(string_agg(a::text, '' order by a.id)), '') from attendance_log a where a.profile_id in ${real}) as attendance_log,
 (select count(*) || ':' || coalesce(md5(string_agg(h::text, '' order by h.id)), '') from hours_log h) as hours_log,
 (select count(*) || ':' || coalesce(md5(string_agg(p::text, '' order by p.id)), '') from profiles p where p.full_name not like '${T}%') as profiles,
 (select count(*) || ':' || coalesce(md5(string_agg(r::text, '' order by r.id)), '') from attendance_edit_requests r) as attendance_edit_requests,
 (select count(*) || ':' || coalesce(md5(string_agg(x::text, '' order by x.id)), '') from attendance_absences x where x.profile_id in ${real}) as attendance_absences,
 (select count(*) || ':' || coalesce(md5(string_agg(x::text, '' order by x.id)), '') from attendance_month_approvals x where x.profile_id in ${real}) as attendance_month_approvals,
 (select count(*) || ':' || coalesce(md5(string_agg(c::text, '' order by c.id)), '') from clients c) as clients,
 (select count(*) || ':' || coalesce(md5(string_agg(t::text, '' order by t.id)), '') from transactions t where coalesce(t.client_name,'') not like '[TEST-R53]%') as transactions,
 (select count(*) || ':' || coalesce(md5(string_agg(e::text, '' order by e.id)), '') from billing_events e where e.transaction_id not in (select id from transactions where coalesce(client_name,'') like '[TEST-R53]%')) as billing_events`
const r = await sql(q)
if (r.status >= 300) throw new Error(JSON.stringify(r.body))
const cur = r.body[0]
const mode = process.argv[2]
const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
all[mode] = cur
writeFileSync(file, JSON.stringify(all, null, 1))
console.log(mode, JSON.stringify(cur))
if (mode === 'after' && all.before) {
  const bad = Object.keys(cur).filter((k) => cur[k] !== all.before[k])
  console.log(bad.length ? 'CHANGED: ' + bad.join(', ') : 'REAL DATA UNCHANGED (all ' + Object.keys(cur).length + ' tables identical)')
}
