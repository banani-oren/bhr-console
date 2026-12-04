import { call } from './_http.mjs'
const body = { dtStart: '2026-12-01T00:00:00', dtEnd: '2026-12-04T23:59:59', aInvoiceTypes: [0] }
const t0 = Date.now()
for (let i = 0; i < 8; i++) {
  const r = await call('PUT', '/api/documents/search', body)
  console.log(`+${Math.round((Date.now() - t0) / 1000)}s`, r.status, r.json?.iCode ?? 'ok', r.json?.documents?.length ?? '')
  if (r.status === 200) break
  await new Promise((s) => setTimeout(s, 15000))
}
