// Appends to the Repair 63 migration the live bhr_audit_row() with ONE extra label branch (cashflow_scenario_items).
// Everything else is the live text verbatim (read from pg_get_functiondef; written as UTF-8, never through a shell var).
import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const f = 'supabase/migrations/20261210_2_repair63_cashflow_scenarios.sql'
const src = readFileSync(f, 'utf8')
if (src.includes('-- ── bhr_audit_row (Repair 63')) { console.log('already appended'); process.exit(0) }
const live = (await sql(`select pg_get_functiondef('public.bhr_audit_row'::regproc) d`)).body[0].d
const anchor = "    else\n      v_parent := null;\n      v_bkey   := v_row_id::text;\n      v_label  := v_base ->> 'name';"
if (live.split(anchor).length !== 2) throw new Error('anchor not found exactly once')
const branch = "    elsif TG_TABLE_NAME = 'cashflow_scenario_items' then\n      -- Repair 63\n      v_parent := nullif(v_base ->> 'expense_id', '')::uuid;\n      v_bkey   := v_row_id::text;\n      select name into v_parent_name from public.cashflow_expenses where id = v_parent;\n      v_label  := 'תרחיש · ' || coalesce(v_parent_name, '');\n"
const fn = live.replace(anchor, branch + anchor)
writeFileSync(f, src + '\n-- ── bhr_audit_row (Repair 63): + label branch for cashflow_scenario_items; rest verbatim ──\n' + fn.trimEnd() + ';\n')
console.log('appended', fn.length)
