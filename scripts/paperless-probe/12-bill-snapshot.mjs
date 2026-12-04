// Read-only: highest Bill number + any [TEST-R42] doc. Usage: node 12-bill-snapshot.mjs <label> [waitSeconds]
import { call } from './_http.mjs'
import { writeFileSync } from 'node:fs'
const label = process.argv[2] || 'snap'
await new Promise((s) => setTimeout(s, Number(process.argv[3] || 0) * 1000))
const r = await call('PUT', '/api/documents/search', { dtStart: '2026-12-01T00:00:00', dtEnd: '2026-12-05T23:59:59', aInvoiceTypes: [0] })
const d = (r.json?.documents || []).map((x) => ({ ...x, sURL: x.sURL ? new URL(x.sURL).origin + new URL(x.sURL).pathname : undefined }))
const bills = d.filter((x) => x.sInvoiceType === 'Bill').map((x) => Number(x.sDocNumber)).filter(Boolean)
const out = { label, at: new Date().toISOString(), status: r.status, iCode: r.json?.iCode, n: d.length, highestBill: bills.length ? Math.max(...bills) : null, bills, testDocs: d.filter((x) => JSON.stringify(x).includes('TEST-R42')).length }
console.log(JSON.stringify(out))
writeFileSync(`scripts/paperless-probe/out/snap-${label}.json`, JSON.stringify({ ...out, docs: d }, null, 1))
if (r.json?.documents?.[0]) {
  const b = r.json.documents.find((x) => x.sDocNumber === '10182')
  if (b) { const u = new URL(b.sURL); console.log('url params:', [...u.searchParams.keys()].join(','), u.searchParams.get('X-Amz-Expires') ?? ''); const g = await fetch(b.sURL); const buf = Buffer.from(await g.arrayBuffer()); console.log('GET', g.status, g.headers.get('content-type'), buf.length, buf.slice(0, 5).toString()) }
}
