// Appends to the Repair 68 migration the live bhr_audit_row() with ONE extra label branch (finance_category_rules).
import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const f = 'supabase/migrations/20261212_2_repair68_finance_movements.sql'
const src = readFileSync(f, 'utf8')
if (src.includes('-- ── bhr_audit_row (Repair 68')) { console.log('already appended'); process.exit(0) }
const live = (await sql(`select pg_get_functiondef('public.bhr_audit_row'::regproc) d`)).body[0].d
const anchor = "    else\n      v_parent := null;\n      v_bkey   := v_row_id::text;\n      v_label  := v_base ->> 'name';"
if (live.split(anchor).length !== 2) throw new Error('anchor not found exactly once')
if (live.includes('finance_category_rules')) throw new Error('branch already live')
const branch = "    elsif TG_TABLE_NAME = 'finance_category_rules' then\n      -- Repair 68\n      v_parent := null;\n      v_bkey   := v_row_id::text;\n      v_label  := 'כלל סיווג · ' || coalesce(v_base ->> 'pattern', '');\n"
writeFileSync(f, src + '\n-- ── bhr_audit_row (Repair 68): + label branch for finance_category_rules; rest verbatim ──\n' + live.replace(anchor, branch + anchor).trimEnd() + ';\n')
console.log('appended')
