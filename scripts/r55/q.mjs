// node scripts/r51/q.mjs "<sql>" — runs SQL through the Management API and prints the result.
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(process.argv[2])
console.log(r.status, JSON.stringify(r.body).slice(0, 4000))
