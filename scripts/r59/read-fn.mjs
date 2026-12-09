// Repair 59 — read back the live placement functions (read-only).
import { writeFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const names = process.argv.slice(2)
for (const n of names) {
  const r = await sql(`select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.proname='${n}'`)
  const d = r.body?.[0]?.d ?? JSON.stringify(r.body)
  writeFileSync(`${process.env.TEMP}/r59-${n}.sql`, d, 'utf8')
  console.log(n, 'len', d.length, 'issue_status refs', (d.match(/paperless_issue_status/g) || []).length, 'protected refs', (d.match(/bhr_billing_event_protected/g) || []).length)
}
