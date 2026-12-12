// Repair 70 — apply the migration through the Management API (file read as UTF-8), then verify.
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(readFileSync('supabase/migrations/20261212_5_repair70_invoice_mail.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 400))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select table_name, count(*) cols from information_schema.columns where table_name like 'invoice_%' group by 1 order by 1`)
await q(`select tablename, policyname, cmd from pg_policies where tablename like 'invoice_%' order by 1`)
await q(`select jobname, schedule, active from cron.job where jobname = 'r70-invoice-mail-tick'`)
await q(`select paperless_inbox, notify_email, idit_email, last_monthly_run_month from invoice_mail_settings`)
await q(`select extname from pg_extension where extname in ('pg_cron','pg_net')`)
