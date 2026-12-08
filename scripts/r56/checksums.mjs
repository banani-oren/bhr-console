// node checksums.mjs before|after — md5 of every REAL row (no [TEST-R56] rows) of the tables Repair 56 can touch.
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { sql, TAG } from './lib.mjs'
const q = `select
 (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from transactions t where client_name not like '${TAG}%') transactions,
 (select count(*) from transactions where client_name not like '${TAG}%') tx_n,
 (select md5(coalesce(string_agg(e::text, '|' order by e.id), '')) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name not like '${TAG}%') billing_events,
 (select count(*) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name not like '${TAG}%') ev_n,
 (select md5(coalesce(string_agg(m::text, '|' order by m.id), '')) from billing_event_emails m where m.client_id is null or m.client_id not in (select id from clients where name like '${TAG}%')) billing_event_emails,
 (select md5(coalesce(string_agg(c::text, '|' order by c.id), '')) from clients c where name not like '${TAG}%') clients,
 (select count(*) from audit_log) audit_rows,
 (select count(*) from storage.objects where bucket_id = 'paperless-invoices') pdf_objects`
const r = await sql(q)
const row = r.body[0]
const which = process.argv[2] ?? 'before'
writeFileSync(`scripts/r56/out/checksums-${which}.json`, JSON.stringify(row, null, 1))
console.log(which, JSON.stringify(row))
if (which === 'after' && existsSync('scripts/r56/out/checksums-before.json')) {
  const b = JSON.parse(readFileSync('scripts/r56/out/checksums-before.json', 'utf8'))
  for (const k of ['transactions', 'tx_n', 'billing_events', 'ev_n', 'billing_event_emails', 'clients']) console.log(b[k] === row[k] ? 'SAME' : 'DIFF', k)
  console.log('audit rows', b.audit_rows, '→', row.audit_rows, '· pdf objects', b.pdf_objects, '→', row.pdf_objects)
}
