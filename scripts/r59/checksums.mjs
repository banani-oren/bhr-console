// node checksums.mjs before|after — md5 of every REAL row (no [TEST-…] rows of any phase). Read-only.
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const T = `'[TEST-%'`
const q = `select
 (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from transactions t where client_name not like ${T}) transactions,
 (select md5(coalesce(string_agg(e::text, '|' order by e.id), '')) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name not like ${T}) billing_events,
 (select count(*) from billing_events e join transactions t on t.id = e.transaction_id where t.client_name not like ${T}) ev_n,
 (select md5(coalesce(string_agg(c::text, '|' order by c.id), '')) from clients c where name not like ${T}) clients,
 (select md5(coalesce(string_agg(p::text, '|' order by p.id), '')) from profiles p where full_name not like ${T}) profiles,
 (select count(*) from storage.objects where bucket_id = 'paperless-invoices') pdf_objects,
 (select count(*) from transactions where client_name like ${T}) test_deals,
 (select count(*) from clients where name like ${T}) test_clients,
 (select count(*) from profiles where full_name like ${T}) test_profiles`
const r = await sql(q)
const row = r.body[0]
const which = process.argv[2] ?? 'before'
writeFileSync(`scripts/r59/out/checksums-${which}.json`, JSON.stringify(row, null, 1))
console.log(which, JSON.stringify(row))
if (which === 'after' && existsSync('scripts/r59/out/checksums-before.json')) {
  const b = JSON.parse(readFileSync('scripts/r59/out/checksums-before.json', 'utf8'))
  for (const k of ['transactions', 'billing_events', 'ev_n', 'clients', 'profiles', 'pdf_objects']) console.log(b[k] === row[k] ? 'SAME' : 'DIFF', k)
}
