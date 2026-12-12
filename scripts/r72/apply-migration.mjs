// Apply the Repair 72 migration through the Management API (file read as UTF-8), then verify.
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(readFileSync('supabase/migrations/20261212_7_repair72_recon_notes.sql', 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 400))
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
const T = "('recon_notes','recon_note_checks','movement_document_links','recon_series_rules')"
await q(`select table_name, count(*) cols from information_schema.columns where table_name in ${T} group by 1 order by 1`)
await q(`select tablename, policyname, cmd from pg_policies where tablename in ${T} order by 1`)
await q(`select relname, relrowsecurity from pg_class where relname in ${T}`)
await q(`select tgname from pg_trigger where tgrelid::regclass::text in ${T} and not tgisinternal order by 1`)
await q(`select position('recon_series_rules' in pg_get_functiondef('public.bhr_audit_row'::regproc)) > 0 as audit_branch`)
