// Repair 46 — apply a migration file through the Management API (UTF-8, never via a shell variable).
import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const file = process.argv[2]
const r = await sql(readFileSync(file, 'utf8'))
console.log(r.status, typeof r.body === 'string' ? r.body.slice(0, 300) : JSON.stringify(r.body).slice(0, 300))
if (r.status >= 300) process.exit(1)
