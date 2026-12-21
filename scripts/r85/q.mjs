// Repair 85: run one read query through the Management API (prints JSON). Usage: node scripts/r85/q.mjs "select …"
import { sql } from '../r76/lib.mjs'
const r = await sql(process.argv.slice(2).join(' '))
console.log(JSON.stringify(r.body).slice(0, 12000))
