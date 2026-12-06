import { sql } from '../paperless-probe/_env.mjs'
const names = process.argv.slice(2)
const r = await sql(`select p.proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname = any(array[${names.map(n=>`'${n}'`).join(',')}])`)
for (const f of r.body) console.log('-----', f.proname, '\n' + f.d)
