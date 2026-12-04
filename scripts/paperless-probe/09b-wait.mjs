import { call } from './_http.mjs'
await new Promise((s) => setTimeout(s, 300000))
const r = await call('PUT', '/api/documents/search', { dtStart: '2026-12-01T00:00:00', dtEnd: '2026-12-04T23:59:59', aInvoiceTypes: [0] })
console.log('after 300s quiet:', r.status, r.json?.iCode ?? 'ok', r.json?.documents?.length ?? '')
