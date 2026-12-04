import { sql } from '../paperless-probe/_env.mjs'
const r = await sql("select count(*) n, max(synced_at) s, count(*) filter (where tax_digits is not null) with_tax, count(distinct sid) d from paperless_clients")
console.log(JSON.stringify(r.body))
