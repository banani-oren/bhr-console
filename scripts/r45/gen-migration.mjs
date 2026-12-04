// Builds supabase/migrations/20261204_2_repair45_paperless_issue.sql from the LIVE function bodies (UTF-8 safe).
import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const get = async (sig) => (await sql(`select pg_get_functiondef('${sig}'::regprocedure) d`)).body[0].d
let save = await get('public.save_transaction_with_events(text,uuid,jsonb,jsonb,boolean,date)')
let plc = await get('public.bhr_apply_placement_status(uuid,text,date)')

const PROT = "coalesce(paperless_issue_status, '') not in ('issuing', 'unknown', 'issued')"
const rep = (s, from, to) => { if (s.split(from).length !== 2) throw new Error('pattern not unique: ' + from); return s.replace(from, to) }
save = rep(save, "  delete from billing_events\n    where transaction_id = v_txn_id\n      and status in ('pending', 'to_bill');",
  "  -- Repair 45: an event with a Paperless issue in progress / unknown / done is never deleted by a deal save.\n  delete from billing_events\n    where transaction_id = v_txn_id\n      and status in ('pending', 'to_bill')\n      and " + PROT + ";")
save = rep(save, "        and status in ('pending', 'to_bill')\n        and billing_date > p_work_end_date;",
  "        and status in ('pending', 'to_bill')\n        and " + PROT + "\n        and billing_date > p_work_end_date;")
plc = rep(plc, "or be.status in ('billed', 'paid')) as has_doc",
  "or be.status in ('billed', 'paid')\n              or coalesce(be.paperless_issue_status, '') in ('issuing', 'unknown', 'issued')) as has_doc")

const head = readFileSync(new URL('./migration-head.sql', import.meta.url), 'utf8')
const tail = readFileSync(new URL('./migration-tail.sql', import.meta.url), 'utf8')
writeFileSync(new URL('../../supabase/migrations/20261204_2_repair45_paperless_issue.sql', import.meta.url), head + '\n-- ── save_transaction_with_events (Repair 45: protect events with a Paperless issue) ──\n' + save + ';\n\n-- ── bhr_apply_placement_status (Repair 45: never auto-cancel an event with a Paperless issue) ──\n' + plc + ';\n\n' + tail)
console.log('written')
