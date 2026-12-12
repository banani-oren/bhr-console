// Apply the Repair 73 migration through the Management API (file read as UTF-8), then verify.
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(readFileSync('supabase/migrations/20261212_8_repair73_forward_feedback.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select table_name, column_name, data_type from information_schema.columns where table_name in ('invoice_candidates','invoice_forwards') and column_name in ('attachments','doc_kind','supplier_link','prior_forward_at','prior_forward_subject','attachment_names','result','result_at','notification_id','notification_subject','result_detail') order by 1,2`)
await q(`select tablename, policyname, cmd from pg_policies where tablename in ('invoice_candidates','invoice_forwards')`)
await q(`select result, count(*) from invoice_forwards group by 1`)
