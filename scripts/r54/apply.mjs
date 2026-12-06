import { readFileSync } from 'node:fs'
import { sql } from '../paperless-probe/_env.mjs'
const f = process.argv[2]
const q = readFileSync(f, 'utf8')
if (q.includes('\uFFFD')) throw new Error('U+FFFD in migration')
const r = await sql(q)
console.log(r.status, JSON.stringify(r.body).slice(0, 400))
