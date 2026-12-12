// Apply the Repair 66 migration through the Management API, then confirm by querying.
import { readFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261212_repair66_credit_limit.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name='cashflow_settings' and column_name='credit_limit_agorot'`)
await q(`select conname, pg_get_constraintdef(oid) def from pg_constraint where conname='cashflow_settings_credit_limit_check'`)
