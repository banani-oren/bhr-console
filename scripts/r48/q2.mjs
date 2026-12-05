import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => { const r = await sql(s); console.log(JSON.stringify(r.body,null,1).slice(0,6000)) }
await q(`select pg_get_functiondef('public.current_user_role'::regprocedure) d`)
await q(`select tgname, pg_get_triggerdef(oid) d from pg_trigger where tgrelid in ('public.billing_events'::regclass,'public.transactions'::regclass) and not tgisinternal`)
await q(`select count(*) from transactions; select count(*) from billing_events`)
await q(`select id,name from billing_events limit 0`).catch(()=>{})
