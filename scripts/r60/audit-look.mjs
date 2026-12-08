import { sql } from './lib.mjs'
const r = (await sql(`select occurred_at, actor_name, action, changes from audit_log where table_name='billing_events' and row_id in ('930742ca-f4d5-45c3-8676-12fd8dfb0d7a','23e09f9e-6468-48ac-a2ed-cc5de52c2f05') and occurred_at > '2026-12-05' order by occurred_at`)).body
for (const x of r) console.log(x.occurred_at, x.actor_name, x.action, JSON.stringify(x.changes).slice(0, 600))
const b = (await sql(`select paperless_bill_closed_manually_at, paperless_receipt_date, paperless_receipt_payments from billing_events where id='930742ca-f4d5-45c3-8676-12fd8dfb0d7a'`)).body
console.log(JSON.stringify(b))
const m = (await sql(`select kind, sent_at, graph_status, event_id from billing_event_emails where event_id in ('930742ca-f4d5-45c3-8676-12fd8dfb0d7a','23e09f9e-6468-48ac-a2ed-cc5de52c2f05')`)).body
console.log('emails', JSON.stringify(m))
