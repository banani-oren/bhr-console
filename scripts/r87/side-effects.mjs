// read-only: what the page's own background calls did in the last 30 minutes + who the saved rows are stamped with
import { sql, state } from './lib.mjs'
const q = async (n, s) => console.log(n, JSON.stringify((await sql(s)).body).slice(0, 900))
await q('forwards', "select count(*)::int n, count(*) filter (where auto)::int auto from invoice_forwards where created_at > now() - interval '30 minutes'")
await q('runs', "select * from invoice_mail_runs where started_at > now() - interval '30 minutes' order by started_at desc limit 5")
await q('settings', "select last_auto_search_at, last_inbox_scan_at, last_mail_scan_at from invoice_mail_settings")
await q('inbox events', "select count(*)::int n from paperless_inbox_events where created_at > now() - interval '30 minutes'")
await q('requests', "select count(*)::int n from invoice_requests where created_at > now() - interval '3 hours'")
await q('contacts stamped by a test user', `select supplier_key, address, updated_by from supplier_contacts where updated_by in (${Object.values(state().users).map((u) => `'${u.id}'`).join()})`)
await q('fks to profiles/users', "select conrelid::regclass t, a.attname, confdeltype from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1] where contype='f' and conrelid::regclass::text in ('supplier_contacts','invoice_mail_runs','invoice_forwards','invoice_candidates') and confrelid::regclass::text in ('profiles','auth.users')")
