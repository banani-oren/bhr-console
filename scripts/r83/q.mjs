// Repair 83: run one read-only SQL (argv[2]) via the Management API and print JSON rows.
import { sql } from '../r76/lib.mjs'
const r = await sql(process.argv[2])
console.log(r.status, JSON.stringify(r.body, null, process.argv[3] ? 1 : 0))
