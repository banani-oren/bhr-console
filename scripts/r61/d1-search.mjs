// Repair 61 Part D1 — ONE read-only documents.search, the same shape the new link flow sends: the client's card
// (שמן מרוקאי) + the window bill date − 1 … today + 1 + aInvoiceTypes [2]. Confirms bill 10172 bClosed and receipt 30125.
// Never prints the key. Output (real data) → scripts/r61/out/ (git-ignored); every call is appended to out/calls.log.
import { writeFileSync, appendFileSync } from 'node:fs'
import { call } from '../paperless-probe/_http.mjs'
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const end = new Date(today + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + 1)
const body = { sClientID: 't6l68jqzda', dtStart: '2026-10-04T00:00:00', dtEnd: end.toISOString().slice(0, 10) + 'T23:59:59', aInvoiceTypes: [2] }
const r = await call('PUT', '/api/documents/search', body)
const at = new Date().toISOString()
appendFileSync(new URL('./out/calls.log', import.meta.url), `${at} PUT /api/documents/search ${JSON.stringify(body)} → ${r.status}\n`)
console.log('time', at, 'status', r.status, 'ms', r.ms)
writeFileSync(new URL('./out/d1-search.json', import.meta.url), JSON.stringify(r.json ?? r.text, null, 1))
for (const d of r.json?.documents ?? []) console.log(d.sInvoiceType, d.sDocNumber, String(d.dt).slice(0, 10), 'closed=' + d.bClosed, d.iAmount100, d.iVAT100, 'tax=' + (d.sTaxConfirm ?? ''), 'id=' + d.sDocumentID, 'url=' + (d.sURL ? new URL(d.sURL).hostname : ''), 'items=' + JSON.stringify(d.aItems ?? null).slice(0, 120))
if (r.json?.iCode != null) console.log('iCode', r.json.iCode, r.json.sMessage)
