// read the last 20 min of pnl-sync function logs (Management API analytics; never prints secrets)
import { readFileSync } from 'node:fs'
const env = Object.fromEntries(readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]))
const end = new Date(), start = new Date(end.getTime() - 20 * 60000)
const q = `select timestamp, event_message, source from logs where (source = 'function_logs' or source = 'function_edge_logs') order by timestamp desc limit 30`
const r = await fetch(`https://api.supabase.com/v1/projects/szunbwkmldepkwpxojma/analytics/endpoints/logs?sql=${encodeURIComponent(q)}&iso_timestamp_start=${start.toISOString()}&iso_timestamp_end=${end.toISOString()}`, { headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}` } })
const j = await r.json()
for (const l of j.result ?? []) console.log(l.source, String(l.event_message).slice(0, 400))
if (!j.result) console.log(JSON.stringify(j).slice(0, 500))
