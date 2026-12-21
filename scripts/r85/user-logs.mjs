// Repair 85b: search the platform logs (all sources) per UTC day for the two open-sign-up logins; usage: node scripts/r85/user-logs.mjs 2026-12-20 ... (retention is ~1 day)
import { readFileSync } from 'node:fs'
const env = Object.fromEntries(readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]))
const ids = ['62d76622-8b05-4771-a824-f9d4e58eac2c', 'aa163177-f8c5-423e-994c-f05b7bea5f6c']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function q(sql, start, end) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`https://api.supabase.com/v1/projects/szunbwkmldepkwpxojma/analytics/endpoints/logs?sql=${encodeURIComponent(sql)}&iso_timestamp_start=${start}&iso_timestamp_end=${end}`, { headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}` } })
    const j = await r.json(); if (!/Too Many/.test(JSON.stringify(j))) return j
    await sleep(20000)
  }
}
const days = process.argv.slice(2)
for (const day of days) {
  const s = `${day}T00:00:00.000Z`, e = new Date(Date.parse(s) + 86400000).toISOString()
  const c = await q(`select source, count(*) n from logs group by source`, s, e); await sleep(4000)
  const like = `(event_message like '%audreybrandman%' or event_message like '%${ids[0]}%' or event_message like '%${ids[1]}%')`
  const a = await q(`select timestamp, source, event_message from logs where ${like} order by timestamp limit 50`, s, e); await sleep(4000)
  console.log(day, JSON.stringify(c.result ?? c).slice(0, 300), '| hits:', a.result?.length ?? JSON.stringify(a).slice(0, 200))
  for (const l of a.result ?? []) console.log('   ', new Date(l.timestamp / 1000).toISOString(), l.source, String(l.event_message).slice(0, 400))
}
