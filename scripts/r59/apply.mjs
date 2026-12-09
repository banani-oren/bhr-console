// Apply the Repair 59 migration through the Management API (file read as UTF-8), then read the functions back.
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const f = 'supabase/migrations/20261209_repair59_protected_event_predicate.sql'
const r = await sql(readFileSync(f, 'utf8'))
console.log('apply', r.status, JSON.stringify(r.body).slice(0, 300))
const d = await sql(`select
  position('bhr_billing_event_protected(be) as has_doc' in pg_get_functiondef('public.bhr_apply_placement_status'::regproc)) > 0 uses_predicate,
  position('paperless_unknown' in pg_get_functiondef('public.bhr_apply_placement_status'::regproc)) > 0 has_flag,
  position('resynced' in pg_get_functiondef('public.bhr_apply_placement_status'::regproc)) > 0 keeps_resync,
  position(chr(65533) in pg_get_functiondef('public.bhr_apply_placement_status'::regproc)) bad_chars,
  pg_get_functiondef('public.bhr_billing_event_protected(public.billing_events)'::regprocedure) predicate,
  (select proacl::text from pg_proc where oid='public.bhr_billing_event_protected(public.billing_events)'::regprocedure) acl,
  (select proacl::text from pg_proc where oid='public.set_placement_status'::regproc) set_acl`)
console.log(JSON.stringify(d.body, null, 1))
