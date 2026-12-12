// Repair 69 A — ONE read-only documents.search (iDocType 1 = Expense per the enum), 01/10/2026–31/10/2026.
// Prints the fields returned per expense document (no key, no URL). Raw output → scripts/r69/out/ (git-ignored).
import { writeFileSync, mkdirSync } from 'node:fs'
import { call } from '../paperless-probe/_http.mjs'
const body = JSON.parse(process.argv[2] ?? '{"iDocType":1,"dtStart":"2026-10-01T00:00:00","dtEnd":"2026-10-31T23:59:59"}')
const r = await call('PUT', '/api/documents/search', body)
mkdirSync('scripts/r69/out', { recursive: true })
writeFileSync(`scripts/r69/out/probe-${Date.now()}.json`, JSON.stringify({ at: new Date().toISOString(), body, status: r.status, json: r.json ?? r.text }, null, 1))
console.log(new Date().toISOString(), JSON.stringify(body), '→', r.status, r.len)
const docs = r.json?.documents ?? []
console.log('count', docs.length)
const keys = new Map()
for (const d of docs) for (const k of Object.keys(d)) keys.set(k, (keys.get(k) ?? 0) + 1)
console.log('fields:', JSON.stringify([...keys]))
const exp = docs.filter((d) => !d.sClientID && !d.sInvoiceType)
console.log('expense-like (no client, no invoice type):', exp.length)
for (const d of docs.slice(0, 40)) {
  const { sURL, sDownloadPageURL, ...rest } = d
  console.log(JSON.stringify({ ...rest, sURL: sURL ? '[url]' : undefined, aItems: rest.aItems ? rest.aItems.length + ' items' : undefined }).slice(0, 400))
}
if (!r.json) console.log(String(r.text).slice(0, 300))
