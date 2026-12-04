import { sql } from '../paperless-probe/_env.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
const r = await sql(readFileSync(process.argv[2],'utf8'))
const out = process.argv[3]
if (out) writeFileSync(out, typeof r.body==='string'?r.body:JSON.stringify(r.body,null,1))
else console.log(r.status, JSON.stringify(r.body).slice(0,6000))
