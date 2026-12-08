// node checksums.mjs before|after — md5 of every REAL row (no [TEST-R58] rows). billing_events is hashed WITHOUT the two
// Repair 58 columns, so a DIFF means something other than the allocation-number backfill changed; the backfilled
// columns are reported separately (count of non-null values).
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { sql, TAG } from './lib.mjs'
const q = `select
 (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from transactions t where client_name not like '${TAG}%') transactions,
 (select md5(coalesce(string_agg((to_jsonb(e) - 'paperless_tax_confirm' - 'paperless_receipt_tax_confirm' - 'updated_at')::text, '|' order by e.id), '')) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name not like '${TAG}%') billing_events,
 (select count(*) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name not like '${TAG}%') ev_n,
 (select md5(coalesce(string_agg(m::text, '|' order by m.id), '')) from billing_event_emails m where m.client_id is null or m.client_id not in (select id from clients where name like '${TAG}%')) billing_event_emails,
 (select md5(coalesce(string_agg(c::text, '|' order by c.id), '')) from clients c where name not like '${TAG}%') clients,
 (select count(*) from storage.objects where bucket_id = 'paperless-invoices') pdf_objects`
const r = await sql(q)
const row = r.body[0]
const which = process.argv[2] ?? 'before'
if (which === 'after') {
  const x = await sql(`select count(paperless_tax_confirm) bill, count(paperless_receipt_tax_confirm) receipt from billing_events`)
  row.backfilled = x.body[0]
}
writeFileSync(`scripts/r58/out/checksums-${which}.json`, JSON.stringify(row, null, 1))
console.log(which, JSON.stringify(row))
if (which === 'after' && existsSync('scripts/r58/out/checksums-before.json')) {
  const b = JSON.parse(readFileSync('scripts/r58/out/checksums-before.json', 'utf8'))
  for (const k of ['transactions', 'billing_events', 'ev_n', 'billing_event_emails', 'clients', 'pdf_objects']) console.log(b[k] === row[k] ? 'SAME' : 'DIFF', k)
}
