// Apply the Repair 68 migration through the Management API (file read as UTF-8 — never through a shell variable), then verify.
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(readFileSync('supabase/migrations/20261212_2_repair68_finance_movements.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 400))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select table_name, count(*) cols from information_schema.columns where table_name like 'finance_%' group by 1 order by 1`)
await q(`select count(*) cats, count(*) filter (where savable) savable from finance_categories`)
await q(`select count(*) rules from finance_category_rules`)
await q(`select column_name, column_default from information_schema.columns where table_name='cashflow_expenses' and column_name in ('payment_method','card_ref','match_pattern')`)
await q(`select tablename, policyname, cmd from pg_policies where tablename like 'finance_%' order by 1`)
await q(`select count(*) bad from pg_proc where proname in ('bhr_audit_row','finance_assign_merchant','get_my_mail_connection') and (prosrc like '%' || chr(65533) || '%' or prosrc like '%???%')`)
await q(`select count(*) bad_names from finance_categories where name like '%' || chr(65533) || '%'`)
