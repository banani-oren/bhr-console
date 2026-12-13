import { sql } from '../r74/lib.mjs'
const r = await sql(`select p.proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in (${process.argv.slice(2).map(s=>`'${s}'`).join(',')})`)
if (process.argv[2]) for (const x of r.body) console.log('==== ', x.proname, '\n', x.d)
const t = await sql(`select tgname, tgrelid::regclass t, pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal and tgrelid in ('public.billing_events'::regclass,'public.transactions'::regclass)`)
if (!process.argv[2]) console.log(t.body)
