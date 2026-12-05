import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(process.argv[2]); console.log(r.status, JSON.stringify(r.body, null, 1).slice(0, 4000))
