// Repair 82: read BANANI HR's own business number (עוסק מורשה) from ONE stored bill PDF (READ-ONLY) and store it in
// invoice_mail_settings.business_tax_id (+ business_name) — never printed in full, never written to git. --apply to store.
import { createClient } from '@supabase/supabase-js'
import { env, REF } from '../paperless-probe/_env.mjs'
const svc = createClient(`https://${REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const ev = (await svc.from('billing_events').select('paperless_pdf_path, transactions(client_id)').not('paperless_pdf_path', 'is', null).limit(60)).data ?? []
const seen = new Set(); const pick = ev.filter((e) => { const c = e.transactions?.client_id; if (seen.has(c)) return false; seen.add(c); return true }).slice(0, 4)
const clientIds = new Set(((await svc.from('clients').select('company_id, tax_id')).data ?? []).flatMap((c) => [c.company_id, c.tax_id]).map((x) => String(x ?? '').replace(/\D/g, '')).filter(Boolean))
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
const found = new Map()
for (const e of pick) {
  const dl = await svc.storage.from('paperless-invoices').download(e.paperless_pdf_path)
  if (dl.error) { console.log('download failed'); continue }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await dl.data.arrayBuffer()) }).promise
  const page = await doc.getPage(1)
  const text = (await page.getTextContent()).items.map((i) => i.str).join(' ')
  for (const m of text.matchAll(/(?:עוסק\s*מורשה|ע\.?\s*מ\.?|ח\.?\s*פ\.?|מורשה\s*עוסק)[^0-9]{0,12}(\d{9})/g)) found.set(m[1], (found.get(m[1]) ?? 0) + 1)
  for (const m of text.matchAll(/(\d{9})[^0-9]{0,12}(?:מורשה\s*עוסק|פ\.?\s*ח|מ\.?\s*ע)/g)) found.set(m[1], (found.get(m[1]) ?? 0) + 1)
}
console.log('candidates', [...found.entries()].map(([k, n]) => `***${k.slice(-3)} ×${n}`))
for (const k of [...found.keys()]) if (clientIds.has(k)) found.delete(k)
console.log('after removing client numbers', [...found.entries()].map(([k, n]) => `***${k.slice(-3)} ×${n}`), 'pdfs', pick.length)
const best = [...found.entries()].filter(([, n]) => n === pick.length).sort((a, b) => b[1] - a[1])[0]?.[0]
if (best && process.argv.includes('--apply')) {
  const r = await svc.from('invoice_mail_settings').update({ business_tax_id: best, business_name: 'BANANI HR' }).eq('singleton', true).select('id')
  console.log('stored', r.error?.message ?? r.data.length)
}
