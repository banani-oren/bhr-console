import { call, brief } from './_http.mjs'
console.log(brief(await call('PUT', '/api/documents/search', { dtStart: '2026-11-01T00:00:00', dtEnd: '2026-12-04T23:59:59', aInvoiceTypes: [0] }), 400))
console.log(brief(await call('GET', '/api/invoices/test-connection'), 300))
