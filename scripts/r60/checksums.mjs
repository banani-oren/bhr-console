// node checksums.mjs before|after — md5 of every REAL row (no [TEST-R60] rows). billing_events is hashed WITHOUT the
// 10184 row's allocation + PDF-path columns (the only real change Repair 60 is allowed to make); those are reported separately.
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { sql, TAG } from './lib.mjs'
const EV10184 = '23e09f9e-6468-48ac-a2ed-cc5de52c2f05'
const q = `select
 (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from transactions t where client_name not like '${TAG}%') transactions,
 (select md5(coalesce(string_agg((case when e.id = '${EV10184}' then to_jsonb(e) - 'paperless_tax_confirm' - 'paperless_pdf_path' - 'updated_at' else to_jsonb(e) end)::text, '|' order by e.id), '')) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name not like '${TAG}%') billing_events,
 (select count(*) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name not like '${TAG}%') ev_n,
 (select md5(coalesce(string_agg(m::text, '|' order by m.id), '')) from billing_event_emails m where m.client_id is null or m.client_id not in (select id from clients where name like '${TAG}%')) billing_event_emails,
 (select md5(coalesce(string_agg(c::text, '|' order by c.id), '')) from clients c where name not like '${TAG}%') clients,
 (select md5(coalesce(string_agg(o.name, '|' order by o.name), '')) from storage.objects o where bucket_id = 'paperless-invoices' and o.name not like '%-alloc-%') pdf_objects,
 (select json_build_object('tax', paperless_tax_confirm, 'pdf', paperless_pdf_path) from billing_events where id = '${EV10184}') ev10184`
const r = await sql(q)
const row = r.body[0]
const which = process.argv[2] ?? 'before'
writeFileSync(`scripts/r60/out/checksums-${which}.json`, JSON.stringify(row, null, 1))
console.log(which, JSON.stringify(row))
if (which === 'after' && existsSync('scripts/r60/out/checksums-before.json')) {
  const b = JSON.parse(readFileSync('scripts/r60/out/checksums-before.json', 'utf8'))
  for (const k of ['transactions', 'billing_events', 'ev_n', 'billing_event_emails', 'clients', 'pdf_objects']) console.log(b[k] === row[k] ? 'SAME' : 'DIFF', k)
  console.log('10184', JSON.stringify(b.ev10184), '→', JSON.stringify(row.ev10184))
}
