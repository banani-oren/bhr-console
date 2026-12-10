// Apply the Repair 64 migration through the Management API (file read as UTF-8).
import { readFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261210_3_repair64_recover_months.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name='cashflow_settings' and column_name like 'recover%' order by 1`)
await q(`select conname, pg_get_constraintdef(oid) def from pg_constraint where conname='cashflow_settings_recover_months_check'`)
await q(`select tgname from pg_trigger where tgrelid='public.cashflow_settings'::regclass and not tgisinternal order by 1`)
await q(`select recover_months, recover_months_set_at from cashflow_settings`)
