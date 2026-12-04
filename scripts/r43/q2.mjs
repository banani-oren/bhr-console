import { sql } from '../paperless-probe/_env.mjs'
const r = await sql("select pg_get_triggerdef(oid) d from pg_trigger where tgrelid='public.clients'::regclass and not tgisinternal")
console.log(JSON.stringify(r.body, null, 1))
const f = await sql("select pg_get_functiondef('public.bhr_audit_row'::regproc) d")
console.log(f.body[0].d.slice(0, 5000))
const g = await sql("select proname, prosecdef from pg_proc where proname in ('current_user_role') and pronamespace='public'::regnamespace")
console.log(JSON.stringify(g.body))
