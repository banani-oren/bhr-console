import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(`select proname from pg_proc where proname in ('bhr_sync_fallen_net','bhr_apply_placement_status') and (pg_get_functiondef(oid) like '%'||chr(65533)||'%' or pg_get_functiondef(oid) like '%???%')`)
console.log('U+FFFD functions:', JSON.stringify(r.body))
const t = await sql(`select tgname, tgenabled from pg_trigger where tgname='trg_billing_events_sync_fallen_net'`); console.log(JSON.stringify(t.body))
