// Repair 58 Part A — ONE read-only documents.search (all types, 2026-06-01 → today). Never prints the key.
import { writeFileSync, appendFileSync } from 'node:fs'
import { call } from '../paperless-probe/_http.mjs'
const today = new Date().toISOString().slice(0, 10)
const body = { dtStart: '2026-06-01T00:00:00', dtEnd: today + 'T23:59:59' }
const t = new Date().toISOString()
const r = await call('PUT', '/api/documents/search', body)
appendFileSync(new URL('./out/calls.log', import.meta.url), `${t} PUT /api/documents/search ${JSON.stringify(body)} -> ${r.status} ${r.ms}ms\n`)
console.log('time', t, 'status', r.status, 'ms', r.ms)
writeFileSync(new URL('./out/a-search.json', import.meta.url), JSON.stringify(r.json ?? r.text, null, 1))
const docs = (r.json?.documents ?? []).filter((d) => d.sClientID)
console.log('total', (r.json?.documents ?? []).length, 'with client', docs.length)
