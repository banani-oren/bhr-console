// Apply the Repair 63 migration through the Management API, reading the file as UTF-8 (never through a shell variable).
import { readFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261210_2_repair63_cashflow_scenarios.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select column_name, data_type, is_nullable from information_schema.columns where table_name='cashflow_scenario_items' order by ordinal_position`)
await q(`select tag, string_agg(name, ' | ' order by name) names from cashflow_expenses where tag is not null group by tag order by tag`)
await q(`select relrowsecurity from pg_class where relname='cashflow_scenario_items'`)
await q(`select policyname, cmd from pg_policies where tablename='cashflow_scenario_items'`)
await q(`select tgname from pg_trigger where tgrelid='public.cashflow_scenario_items'::regclass and not tgisinternal order by 1`)
await q(`select position(chr(65533) in pg_get_functiondef('public.bhr_audit_row'::regproc)) bad_fn, position('תרחיש · ' in pg_get_functiondef('public.bhr_audit_row'::regproc)) > 0 branch_ok, position('יתרת בנק' in pg_get_functiondef('public.bhr_audit_row'::regproc)) > 0 r62_ok, position(chr(65533) in pg_get_functiondef('public.bhr_cashflow_scenario_guard'::regproc)) bad_guard`)
await q(`select grantee, privilege_type from information_schema.routine_privileges where routine_name='cashflow_apply_scenario' order by 1`)
