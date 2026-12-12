// Apply the Repair 71 migration through the Management API (file read as UTF-8), then verify.
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(readFileSync('supabase/migrations/20261212_6_repair71_row_details.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 400))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select table_name, string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name in ('private_credit_fingerprints','movement_labels') or (table_name='finance_movements' and column_name in ('value_date','reference','balance_after','txn_type','provider_note','fx_rate','pay_method')) or (table_name='finance_sync_settings' and column_name='private_account_suffix') group by 1 order by 1`)
await q(`select tablename, policyname, cmd from pg_policies where tablename in ('private_credit_fingerprints','movement_labels') order by 1`)
await q(`select relname, relrowsecurity from pg_class where relname in ('private_credit_fingerprints','movement_labels')`)
