// Apply the Repair 58 migration through the Management API, reading the file as UTF-8 (never through a shell variable).
import { readFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const f = 'supabase/migrations/20261208_2_repair58_allocation_number.sql'
const r = await sql(readFileSync(f, 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const c = await sql(`select column_name, data_type, is_nullable from information_schema.columns where table_name='billing_events' and column_name in ('paperless_tax_confirm','paperless_receipt_tax_confirm') order by 1`)
console.log(JSON.stringify(c.body))
const t = await sql(`select tgname from pg_trigger where tgrelid='public.billing_events'::regclass and tgname='trg_billing_events_tax_confirm_clear'`)
console.log(JSON.stringify(t.body))
const d = await sql(`select position(chr(65533) in pg_get_functiondef('public.bhr_guard_paperless_event'::regproc)) bad, position('paperless_tax_confirm' in pg_get_functiondef('public.bhr_guard_paperless_event'::regproc)) > 0 has_col, position('אירוע חיוב' in pg_get_functiondef('public.bhr_guard_paperless_event'::regproc)) > 0 hebrew_ok`)
console.log(JSON.stringify(d.body))
