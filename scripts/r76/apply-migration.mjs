// Applies the Repair 76 migration via the Management API (UTF-8 file body — never shell-piped) and verifies it.
import { readFileSync } from 'node:fs'
import { sql } from '../r74/lib.mjs'
const q = readFileSync('supabase/migrations/20261213_repair76_no_candidate_no_placement.sql', 'utf8')
const r = await sql(q)
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const v = await sql(`select tgname, pg_get_triggerdef(oid) d from pg_trigger where tgname='trg_billing_events_no_candidate_placement'`)
console.log(v.body)
const f = await sql(`select position('מקדמה' in pg_get_functiondef('public.bhr_is_advance_event(text,numeric)'::regprocedure)) > 0 as hebrew_ok, position('גיוס' in pg_get_functiondef('public.bhr_guard_no_candidate_placement()'::regprocedure)) > 0 as giyus_ok`)
console.log(f.body)
