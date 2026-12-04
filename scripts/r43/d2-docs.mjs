// D2 — ONE documents.search over a wide range; saves the raw per-client latest doc to out/d2.json. No retry.
import { call } from '../paperless-probe/_http.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
const today = new Date().toISOString().slice(0, 10)
const r = await call('PUT', '/api/documents/search', { dtStart: '2024-01-01T00:00:00', dtEnd: today + 'T23:59:59' })
console.log('status', r.status, 'iCode', r.json?.iCode ?? '', 'docs', r.json?.documents?.length)
if (r.status !== 200) { console.log('NOT RETRYING. leave D2 clients unlinked.'); process.exit(2) }
const docs = (r.json.documents ?? []).filter((d) => d.sClientID).map((d) => ({ sClientID: d.sClientID, dt: d.dt, sDocNumber: d.sDocNumber, sInvoiceType: d.sInvoiceType }))
mkdirSync('scripts/r43/out', { recursive: true })
writeFileSync('scripts/r43/out/d2.json', JSON.stringify(docs))
console.log('docs with client', docs.length)
