// downloads the stored עידית PDFs (service role) to scripts/r78/out (git-ignored) and dumps the positioned text items
import { writeFileSync } from 'node:fs'
import { svc } from './lib.mjs'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
const { data: reps } = await svc.from('idit_pnl_reports').select('id, pdf_path, received_at').order('received_at', { ascending: false })
for (const r of reps) {
  if (!r.pdf_path) { console.log('no pdf', r.id); continue }
  const { data, error } = await svc.storage.from('idit-reports').download(r.pdf_path)
  if (error) { console.log(error.message); continue }
  const bytes = new Uint8Array(await data.arrayBuffer())
  writeFileSync(`scripts/r78/out/idit-${r.received_at.slice(0, 10)}.pdf`, bytes)
  const doc = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise
  const items = []
  for (let p = 1; p <= doc.numPages; p++) for (const it of (await (await doc.getPage(p)).getTextContent()).items) if (it.str?.trim()) items.push({ str: it.str, x: +it.transform[4].toFixed(1), y: +it.transform[5].toFixed(1), w: +it.width.toFixed(1), h: it.height, page: p })
  writeFileSync(`scripts/r78/out/items-${r.received_at.slice(0, 10)}.json`, JSON.stringify(items))
  console.log(r.id, 'pages', doc.numPages, 'items', items.length)
}
