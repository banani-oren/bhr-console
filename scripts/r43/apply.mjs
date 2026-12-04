// Apply a .sql file via the Management API, reading it as UTF-8 (Hebrew-safe).
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(readFileSync(process.argv[2], 'utf8'))
console.log(r.status, JSON.stringify(r.body).slice(0, 500))
if (r.status >= 300) process.exit(1)
