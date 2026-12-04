import { call } from './_http.mjs'
import { writeFileSync } from 'node:fs'
await new Promise((s) => setTimeout(s, 420000))
const r = await call('PUT', '/api/documents/search', { dtStart: '2026-11-01T00:00:00', dtEnd: '2026-12-04T23:59:59', aInvoiceTypes: [0], iDocType: 2 })
const d = r.json?.documents || []
console.log(r.status, r.json?.iCode ?? '', 'n=' + d.length, 'types=' + JSON.stringify([...new Set(d.map((x) => x.sInvoiceType ?? '(none)'))]))
console.log(d.map((x) => x.sDocNumber + '/' + x.sInvoiceType).join(' '))
const b = d.find((x) => x.sDocNumber === '10182')
if (b) {
  writeFileSync('scripts/paperless-probe/out/doc-10182.json', JSON.stringify(b, null, 1))
  const u = new URL(b.sURL)
  console.log('fields', JSON.stringify({ ...b, sURL: u.origin + u.pathname }))
  console.log('query params:', [...u.searchParams.keys()].join(','))
  for (const k of ['X-Amz-Expires', 'X-Amz-Date', 'Expires']) if (u.searchParams.get(k)) console.log(k, u.searchParams.get(k))
  const g = await fetch(b.sURL); const buf = Buffer.from(await g.arrayBuffer())
  console.log('GET url', g.status, g.headers.get('content-type'), buf.length, 'bytes, head:', buf.slice(0, 5).toString())
}
