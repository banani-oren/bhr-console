// ad-hoc read-only SQL: node scripts/r80/peek.mjs "<sql>"
import { sql } from '../r76/lib.mjs'
console.log(JSON.stringify(await sql(process.argv[2]), null, 1))
