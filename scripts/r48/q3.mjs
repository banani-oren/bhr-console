import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => { const r = await sql(s); console.log(r.body.map?.(x=>Object.values(x)[0]).join('\n') ?? JSON.stringify(r.body)) }
await q(`select pg_get_functiondef(p.oid) from pg_proc p where proname in ('current_user_role','save_transaction_with_events','bhr_audit_row','bhr_guard_paperless_event')`)
