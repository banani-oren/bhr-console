import { call, brief } from './_http.mjs'
import { writeFileSync } from 'node:fs'
const r = await call('PUT', '/api/documents/search', { dtStart: '2026-11-01T00:00:00', dtEnd: '2026-12-04T23:59:59', aInvoiceTypes: [0] })
console.log(r.status, r.ct, r.len)
if (r.json) {
  writeFileSync('scripts/paperless-probe/out/docs-bills-nov-dec.json', JSON.stringify(r.json, null, 1))
  const d = r.json.documents || []
  console.log('count', d.length)
  for (const x of d) console.log(x.sDocNumber, x.dt, x.iAmount100, x.iVAT100, x.sClientName, x.sInvoiceType, 'closed=' + x.bClosed, 'url=' + (x.sURL ? x.sURL.slice(0, 60) + '…' : ''))
  console.log('keys of first:', Object.keys(d[0] || {}))
} else console.log(r.text.slice(0, 500))
