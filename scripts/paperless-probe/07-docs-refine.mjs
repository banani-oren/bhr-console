import { call } from './_http.mjs'
const q = async (label, body) => {
  const r = await call('PUT', '/api/documents/search', body)
  const d = r.json?.documents || []
  console.log(label, r.status, 'n=' + d.length, 'types=' + JSON.stringify([...new Set(d.map((x) => x.sInvoiceType ?? '(none)'))]), 'nums=' + d.map((x) => x.sDocNumber).join(','))
  return d
}
const range = { dtStart: '2026-11-01T00:00:00', dtEnd: '2026-12-04T23:59:59' }
await q('Bill only', { ...range, aInvoiceTypes: [0] })
await q('Bill + iDocType=2', { ...range, aInvoiceTypes: [0], iDocType: 2 })
const d = await q('iDocType=2 only', { ...range, iDocType: 2 })
await q('Bill, no dates', { aInvoiceTypes: [0], sDocNumber: '10182' })
const bill = (await q('Bill+docnum', { ...range, aInvoiceTypes: [0], iDocType: 2, sDocNumber: '10182' }))[0]
if (bill) {
  const u = new URL(bill.sURL)
  console.log('doc 10182 fields:', JSON.stringify({ ...bill, sURL: u.origin + u.pathname, sDocumentID: bill.sDocumentID }))
  console.log('url query param names:', [...u.searchParams.keys()].join(','))
  for (const k of ['X-Amz-Expires', 'X-Amz-Date', 'Expires']) if (u.searchParams.get(k)) console.log(k, u.searchParams.get(k))
  const head = await fetch(bill.sURL, { method: 'GET' }); const buf = Buffer.from(await head.arrayBuffer())
  console.log('url GET', head.status, head.headers.get('content-type'), buf.length, 'bytes', buf.slice(0, 5).toString())
}
