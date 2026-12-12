// Repair 68 — read-only SQL helper: node scripts/r68/q.mjs "<sql>"  (or a .sql file path). Never prints keys.
import { readFileSync, existsSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const a = process.argv[2]
const r = await sql(existsSync(a) ? readFileSync(a, 'utf8') : a)
console.log(JSON.stringify(r, null, 0).replace(/\},\{/g, '},\n{'))
