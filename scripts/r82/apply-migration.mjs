// Applies the Repair 82 migration via the Management API (UTF-8 file body — never shell-piped) and verifies it.
import { readFileSync } from 'node:fs'
import { sql } from '../r76/lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261219_2_repair82_never_decide_alone.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const v = await sql(`select c.relname, c.relrowsecurity, (select count(*) from pg_policies p where p.tablename = c.relname) policies
  from pg_class c where c.relname in ('recon_rule_approvals','supplier_contacts','invoice_requests') order by 1`)
console.log(JSON.stringify(v.body))
console.log(JSON.stringify((await sql(`select kind, label, approved_at, revoked_at from recon_rule_approvals order by kind`)).body))
console.log(JSON.stringify((await sql(`select column_name from information_schema.columns where table_name='invoice_mail_settings' and column_name like 'business%'`)).body))
