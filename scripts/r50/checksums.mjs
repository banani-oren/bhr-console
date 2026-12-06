// Repair 50 QA — checksums of the REAL (non-[TEST-R50]) data: node scripts/r50/checksums.mjs before|after
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const T = '[TEST-R50]'
const file = (process.env.TEMP ?? '.') + '/r50-checksums.json'
const q = `select
 (select count(*) || ':' || coalesce(md5(string_agg(t::text, '' order by t.id)), '') from transactions t where t.client_name not like '${T}%') as transactions,
 (select count(*) || ':' || coalesce(md5(string_agg(e::text, '' order by e.id)), '') from billing_events e where coalesce(e.description,'') not like '${T}%') as billing_events,
 (select count(*) || ':' || coalesce(md5(string_agg(h::text, '' order by h.id)), '') from hours_log h) as hours_log,
 (select count(*) || ':' || coalesce(md5(string_agg(a::text, '' order by a.id)), '') from attendance_log a) as attendance_log,
 (select count(*) || ':' || coalesce(md5(string_agg(p::text, '' order by p.id)), '') from profiles p where p.full_name not like '${T}%') as profiles,
 (select count(*) || ':' || coalesce(md5(string_agg(c::text, '' order by c.id)), '') from clients c where c.name not like '${T}%') as clients,
 (select count(*) || ':' || coalesce(md5(string_agg(m::text, '' order by m.id)), '') from billing_event_emails m where m.body not like '%${T}%') as billing_event_emails,
 (select count(*) || ':' || coalesce(md5(string_agg(c::text, '' order by c.profile_id)), '') from ms_mail_connections c where c.profile_id not in (select id from profiles where full_name like '${T}%')) as ms_mail_connections`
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
