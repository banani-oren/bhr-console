// node scripts/r62/checksums.mjs before|after — md5 of every row of every existing public table (+ storage object names).
// Repair 62 only ADDS tables: every hash must be identical before and after. audit_log is append-only and also receives
// Oren's own activity, so it is compared on rows that are NOT about the new cashflow_* tables.
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { sql } from './lib.mjs'
const NEW = ['cashflow_expenses', 'cashflow_bank_balances', 'cashflow_settings']
const tl = await sql(`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1`)
const tables = tl.body.map((r) => r.table_name).filter((t) => !NEW.includes(t) && t !== 'audit_log')
const parts = tables.map((t) => `(select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) || ':' || count(*) from public."${t}" x) "${t}"`)
parts.push(`(select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) || ':' || count(*) from public.audit_log a where a.table_name not like 'cashflow_%' and a.occurred_at < '${process.argv[3] ?? '2099-01-01'}') audit_log_non_cashflow`)
parts.push(`(select md5(coalesce(string_agg(o.bucket_id || '/' || o.name, '|' order by o.bucket_id, o.name), '')) from storage.objects o) storage_objects`)
const r = await sql(`select ${parts.join(',\n')}`)
if (!Array.isArray(r.body)) { console.log(r.body); process.exit(1) }
const row = r.body[0]
const which = process.argv[2] ?? 'before'
writeFileSync(`scripts/r62/out/checksums-${which}.json`, JSON.stringify(row, null, 1))
console.log(which, Object.keys(row).length, 'tables hashed')
if (which === 'after' && existsSync('scripts/r62/out/checksums-before.json')) {
  const b = JSON.parse(readFileSync('scripts/r62/out/checksums-before.json', 'utf8'))
  let diff = 0
  for (const k of Object.keys(b)) if (b[k] !== row[k]) { diff++; console.log('DIFF', k, b[k], '→', row[k]) }
  console.log(diff ? `${diff} DIFFERENT` : 'ALL IDENTICAL')
}
