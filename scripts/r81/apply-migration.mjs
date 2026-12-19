// Applies the Repair 81 migration via the Management API (UTF-8 file body — never shell-piped) and verifies it.
import { readFileSync } from 'node:fs'
import { sql } from '../r76/lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261219_repair81_entry_checks.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const v = await sql(`select c.relname, c.relrowsecurity, (select count(*) from pg_policies p where p.tablename = c.relname) policies
  from pg_class c where c.relname in ('entry_checks','entry_check_runs','entry_check_settings') order by 1`)
console.log(JSON.stringify(v.body))
console.log(JSON.stringify((await sql(`select jobname, schedule from cron.job where jobname = 'r81-entry-checks-tick'`)).body))
console.log(JSON.stringify((await sql(`select grantee, privilege_type, column_name from information_schema.column_privileges where table_name='entry_checks' and grantee='authenticated' and privilege_type='UPDATE' order by 3`)).body))
