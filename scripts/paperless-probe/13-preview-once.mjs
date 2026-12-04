// Repair 42 §3.4 — ONE preview call. bIsPreview:true, iType 0 (Bill). NEVER retried.
// Notify flags: spec says 0=Notify(default), 1=Don't notify -> we send 1 for both.
import { call } from './_http.mjs'
import { writeFileSync, existsSync } from 'node:fs'
const LOCK = 'scripts/paperless-probe/out/preview-called.lock'
if (existsSync(LOCK)) { console.log('ALREADY CALLED — refusing'); process.exit(1) }
await new Promise((s) => setTimeout(s, 400000))
const body = {
  type: { iType: 0, bIsPreview: true, sUniqueID: 'BHR-R42-PREVIEW-001', sRemark: '[TEST-R42] תצוגה מקדימה בלבד — לא להפקה', iNotifyClientByEmail: 1, iNotifyClientBySMS: 1 },
  client: { sPaperlessID: 'ow2rm6a9yg' },
  items: [{ sProductName: '[TEST-R42] בדיקה', dCount: 1, dPrice: 1 }],
}
const bytes = Buffer.from(JSON.stringify(body), 'utf8')
if (bytes.toString('utf8').includes('\uFFFD') || !bytes.toString('utf8').includes('תצוגה')) { console.log('ENCODING CHECK FAILED'); process.exit(1) }
console.log('body bytes ok', bytes.length, 'notify flags', body.type.iNotifyClientByEmail, body.type.iNotifyClientBySMS, 'preview', body.type.bIsPreview)
writeFileSync(LOCK, new Date().toISOString())
const r = await call('PUT', '/api/invoices/create', body)
const j = r.json
console.log('create ->', r.status, r.err ?? '', 'ms', r.ms, JSON.stringify(j ? { ...j, invoices: j.invoices?.map((i) => ({ ...i, sURL: i.sURL ? i.sURL.split('?')[0] : i.sURL, sDownloadPageURL: i.sDownloadPageURL ? i.sDownloadPageURL.split('?')[0] : i.sDownloadPageURL })) } : r.text.slice(0, 300)))
writeFileSync('scripts/paperless-probe/out/preview-result.json', JSON.stringify({ status: r.status, err: r.err, json: j, text: j ? undefined : r.text }, null, 1))
