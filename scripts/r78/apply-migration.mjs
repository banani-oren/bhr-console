// Applies the Repair 78 migration via the Management API (UTF-8 file body — never shell-piped) and verifies it.
import { readFileSync } from 'node:fs'
import { sql } from '../r76/lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261216_repair78_pnl.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const v = await sql(`select c.relname, c.relrowsecurity, (select count(*) from pg_policies p where p.tablename = c.relname) policies
  from pg_class c where c.relname in ('idit_pnl_reports','idit_pnl_lines','paperless_income_docs','pnl_account_map','pnl_syncs') order by 1`)
console.log(JSON.stringify(v.body))
const m = await sql(`select count(*) n, bool_or(account = 'הנח"ש וייעוץ') hebrew_ok from public.pnl_account_map`)
console.log(JSON.stringify(m.body), JSON.stringify((await sql(`select id, public from storage.buckets where id='idit-reports'`)).body))
