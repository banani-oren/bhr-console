// Applies the Repair 80 migration via the Management API (UTF-8 file body — never shell-piped) and verifies it.
import { readFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261216_3_repair80_payroll.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const v = await sql(`select c.relname, c.relrowsecurity, (select count(*) from pg_policies p where p.tablename = c.relname) policies
  from pg_class c where c.relname in ('payroll_sources','payroll_months','payroll_pension') order by 1`)
console.log(JSON.stringify(v.body))
console.log(JSON.stringify((await sql(`select pg_get_constraintdef(oid) d from pg_constraint where conname='pnl_syncs_kind_check'`)).body))
