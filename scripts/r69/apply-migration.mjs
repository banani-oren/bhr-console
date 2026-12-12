// Apply the Repair 69 migration through the Management API (file read as UTF-8), then verify.
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(readFileSync('supabase/migrations/20261212_4_repair69_expense_recon.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 400))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select table_name, count(*) cols from information_schema.columns where table_name in ('paperless_expenses','paperless_expense_syncs','supplier_aliases','expense_recon_decisions','expense_recon_months') group by 1 order by 1`)
await q(`select tablename, policyname, cmd from pg_policies where tablename in ('paperless_expenses','paperless_expense_syncs','supplier_aliases','expense_recon_decisions','expense_recon_months') order by 1`)
await q(`select count(*) bad from pg_proc where proname = 'bhr_audit_row' and (prosrc like '%' || chr(65533) || '%' or prosrc like '%???%')`)
await q(`select position('expense_recon_decisions' in prosrc) > 0 has_branch from pg_proc where proname = 'bhr_audit_row'`)
