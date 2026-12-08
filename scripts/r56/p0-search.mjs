// Repair 56 Phase 0 — ONE read-only documents.search (Bills + InvoiceReceipts, 2026-10-01 → today). Never prints the key.
import { writeFileSync } from 'node:fs'
import { call } from '../paperless-probe/_http.mjs'
const today = new Date().toISOString().slice(0, 10)
const r = await call('PUT', '/api/documents/search', { dtStart: '2026-10-01T00:00:00', dtEnd: today + 'T23:59:59', iDocType: 0 })
console.log('time', new Date().toISOString(), 'status', r.status, 'ms', r.ms)
writeFileSync(new URL('./out/p0-search.json', import.meta.url), JSON.stringify(r.json ?? r.text, null, 1))
const docs = (r.json?.documents ?? []).filter((d) => d.sClientID)
console.log('docs with client', docs.length)
for (const d of docs) console.log(d.sInvoiceType, d.sDocNumber, String(d.dt).slice(0, 10), 'closed=' + d.bClosed, d.iAmount100, d.iVAT100, d.sClientID, (d.sClientName || '').slice(0, 20), 'items=' + JSON.stringify(d.aItems ?? null).slice(0, 160), 'mod=' + (d.dtModified ?? ''))
