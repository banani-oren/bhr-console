// Appends to the Repair 62 migration the live bhr_audit_row() with ONE extra label branch (bank balances + settings).
// Everything else is the live text verbatim (read from pg_get_functiondef; written as UTF-8, never through a shell var).
import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const f = 'supabase/migrations/20261210_repair62_cashflow.sql'
const src = readFileSync(f, 'utf8')
if (src.includes('-- ── bhr_audit_row (Repair 62')) { console.log('already appended'); process.exit(0) }
const live = (await sql(`select pg_get_functiondef('public.bhr_audit_row'::regproc) d`)).body[0].d
const anchor = "    else\n      v_parent := null;\n      v_bkey   := v_row_id::text;\n      v_label  := v_base ->> 'name';"
if (live.split(anchor).length !== 2) throw new Error('anchor not found exactly once')
const branch = "    elsif TG_TABLE_NAME = 'cashflow_bank_balances' then\n      -- Repair 62\n      v_parent := null;\n      v_bkey   := v_row_id::text;\n      v_label  := 'יתרת בנק · ' || to_char((v_base ->> 'as_of')::date, 'DD/MM/YYYY');\n    elsif TG_TABLE_NAME = 'cashflow_settings' then\n      -- Repair 62\n      v_parent := null;\n      v_bkey   := v_row_id::text;\n      v_label  := 'הגדרות תזרים';\n"
const fn = live.replace(anchor, branch + anchor)
writeFileSync(f, src + '\n-- ── bhr_audit_row (Repair 62): + label branches for cashflow_bank_balances / cashflow_settings; rest verbatim ──\n' + fn.trimEnd() + ';\n')
console.log('appended', fn.length)
