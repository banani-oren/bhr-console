// read-only: CPU time of the deployed invoice-mail-search during the real runs (edge limit ≈ 2,000 ms) + any limit error, last 3 h
import { env } from './lib.mjs'
const end = new Date(), start = new Date(end - 3 * 3600_000)
const q = async (s) => (await (await fetch(`https://api.supabase.com/v1/projects/szunbwkmldepkwpxojma/analytics/endpoints/logs?sql=${encodeURIComponent(s)}&iso_timestamp_start=${start.toISOString()}&iso_timestamp_end=${end.toISOString()}`, { headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}` } })).json())
const a = await q(`select timestamp, event_message, log_attributes from logs where source = 'function_logs' order by timestamp desc limit 200`)
if (!a.result) console.log(JSON.stringify(a).slice(0, 400))
const m = (a.result ?? []).map((l) => `${l.event_message} ${JSON.stringify(l.log_attributes ?? '')}`)
console.log('lines', m.length, '· limit errors', m.filter((x) => /CPU time|exceeded|WORKER_LIMIT/i.test(x) && !/cpu_time_used/.test(x)).length)
const cpu = m.map((x) => Number(/cpu_time_used\D{1,5}(\d+)/.exec(x)?.[1])).filter(Boolean); console.log('cpu_time_used per worker (ms), max', Math.max(0, ...cpu), 'n', cpu.length)
const e = await q(`select event_message from logs where source = 'function_edge_logs' order by timestamp desc limit 300`)
const st = {}; for (const l of e.result ?? []) if (/invoice-mail-search/.test(l.event_message)) { const s = /\b(\d{3})\b/.exec(l.event_message)?.[1]; st[s] = (st[s] ?? 0) + 1 }
console.log('HTTP statuses of invoice-mail-search', JSON.stringify(st))
