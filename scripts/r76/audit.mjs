// Read-only: audit history of contguard VP marketing (6b02dfc5...) deal + its events.
import { svc } from '../r74/lib.mjs'
const { data: tx } = await svc.from('transactions').select('*').ilike('position_name', '%marketing%')
for (const t of tx ?? []) console.log('TX', t.id, t.client_name, t.position_name, t.candidate_name, t.entry_date, t.work_start_date, t.close_date, t.warranty_end_date, t.status, JSON.stringify(t.custom_fields))
const id = (tx ?? []).find(t => /contguard/i.test(t.client_name ?? ''))?.id
const { data: ev } = await svc.from('billing_events').select('*').eq('transaction_id', id).order('event_index')
for (const e of ev ?? []) console.log('EV', JSON.stringify(e))
const { data: a, error } = await svc.from('audit_log').select('*').gte('occurred_at', '2026-12-13T00:00:00Z').order('id')
if (error) console.log(error.message)
for (const r of a ?? []) { const s = JSON.stringify(r); if (s.includes(id) || /marketing/i.test(s)) console.log(r.id, r.occurred_at, r.table_name, r.action, r.actor_email ?? r.actor_id ?? '', r.source ?? '', r.row_label, JSON.stringify(r.changes).slice(0, 1500)) }
