// Repair 56 Phase 0 — ONE iType 2 (InvoiceReceipt) PREVIEW. bIsPreview:true, notify 1/1, no sCurrency, no sBasedOnDocID.
// Waits 7.5 minutes first (rate limit ≈ 1 call / 7 min). Never retried. Never prints the key.
import { call } from '../paperless-probe/_http.mjs'
import { writeFileSync, existsSync } from 'node:fs'
const LOCK = new URL('./out/p0-preview.lock', import.meta.url)
if (existsSync(LOCK)) { console.log('ALREADY CALLED — refusing'); process.exit(1) }
await new Promise((s) => setTimeout(s, Number(process.argv[2] ?? 450000)))
const body = {
  type: { iType: 2, bIsPreview: true, sUniqueID: 'BHR-R56-PREVIEW-001', iNotifyClientByEmail: 1, iNotifyClientBySMS: 1 },
  client: { sPaperlessID: 'ow2rm6a9yg' },
  items: [{ sProductName: '[TEST-R56] בדיקה', dCount: 1, dPrice: 1, bVAT0: false }],
  payments: [
    { iType: 2, dAmount: 1.0, dtDue: '2026-12-08T00:00:00' },
    { iType: 6, dAmount: 0.18, dtDue: '2026-12-08T00:00:00' },
  ],
}
if (body.type.bIsPreview !== true || body.type.iNotifyClientByEmail !== 1 || body.type.iNotifyClientBySMS !== 1 || 'sCurrency' in body.type || 'sBasedOnDocID' in body.type) { console.log('SAFETY CHECK FAILED'); process.exit(1) }
writeFileSync(LOCK, new Date().toISOString())
console.log('calling at', new Date().toISOString())
const r = await call('PUT', '/api/invoices/create', body)
const j = r.json
console.log('create ->', r.status, r.err ?? '', 'ms', r.ms, JSON.stringify(j ? { ...j, aParams: undefined, invoices: j.invoices?.map((i) => ({ ...i, sURL: i.sURL ? i.sURL.split('?')[0] : i.sURL })) } : String(r.text).slice(0, 300)))
writeFileSync(new URL('./out/p0-preview.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), status: r.status, json: j ? { ...j, aParams: undefined } : null }, null, 1))
if (j?.invoices?.[0]?.sURL) {
  const img = await fetch(j.invoices[0].sURL)
  const buf = Buffer.from(await img.arrayBuffer())
  writeFileSync(new URL('./out/p0-preview.jpg', import.meta.url), buf)
  console.log('image', img.status, img.headers.get('content-type'), buf.length)
}
