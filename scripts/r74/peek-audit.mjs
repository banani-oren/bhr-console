// Read-only: today's audit rows (what Oren entered, incl. the deleted first deal).
import { svc } from './lib.mjs'
const { data, error } = await svc.from('audit_log').select('*').gte('occurred_at', '2026-12-13T00:00:00Z').order('id')
if (error) console.log(error.message)
for (const r of data ?? []) console.log(r.occurred_at, r.table_name, r.action, r.row_label, JSON.stringify(r.changes).slice(0, 1200))
