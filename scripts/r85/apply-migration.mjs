// Repair 85: applies the migration via the Management API (UTF-8 file body — never shell-piped) and verifies it.
import { readFileSync } from 'node:fs'
import { sql } from '../r76/lib.mjs'
const r = await sql(readFileSync('supabase/migrations/20261221_repair85_recon_focus_inbox.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const v = await sql(`select c.relname, c.relrowsecurity, (select count(*) from pg_policies p where p.tablename = c.relname) policies
  from pg_class c where c.relname in ('paperless_inbox_events','recon_user_prefs') order by 1`)
console.log(JSON.stringify(v.body))
console.log(JSON.stringify((await sql(`select table_name, column_name from information_schema.columns where table_schema='public' and ((table_name='invoice_candidates' and column_name in ('match_reasons','found_by')) or (table_name='invoice_forwards' and column_name in ('auto','digest_at')) or (table_name='invoice_mail_settings' and column_name like 'last_%scan%') or (table_name='invoice_mail_settings' and column_name='last_auto_search_at') or (table_name='recon_rule_approvals' and column_name='supplier_key')) order by 1,2`)).body))
console.log(JSON.stringify((await sql(`select conname, pg_get_constraintdef(oid) d from pg_constraint where conname in ('expense_recon_decisions_decision_check','recon_rule_approvals_kind_check','invoice_mail_runs_kind_check')`)).body))
console.log(JSON.stringify((await sql(`select kind, count(*) from recon_rule_approvals where revoked_at is null group by 1`)).body))
