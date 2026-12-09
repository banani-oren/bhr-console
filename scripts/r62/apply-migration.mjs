// Apply the Repair 62 migration through the Management API, reading the file as UTF-8 (never through a shell variable).
import { readFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261210_repair62_cashflow.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select table_name, count(*) cols from information_schema.columns where table_name like 'cashflow_%' group by 1 order by 1`)
await q(`select count(*) n, count(*) filter (where category='private') priv, sum(amount_agorot) total, count(*) filter (where review_note is not null) review from cashflow_expenses`)
await q(`select * from cashflow_settings`)
await q(`select relname, relrowsecurity from pg_class where relname like 'cashflow_%' and relkind='r'`)
await q(`select tablename, policyname, cmd from pg_policies where tablename like 'cashflow_%'`)
await q(`select position(chr(65533) in pg_get_functiondef('public.bhr_audit_row'::regproc)) bad_fn, position('יתרת בנק' in pg_get_functiondef('public.bhr_audit_row'::regproc)) > 0 branch_ok, (select count(*) from cashflow_expenses where position(chr(65533) in name) > 0 or position(chr(65533) in coalesce(review_note,'')) > 0) bad_seed`)
await q(`select tgname from pg_trigger where tgrelid::regclass::text like '%cashflow_%' and not tgisinternal order by 1`)
