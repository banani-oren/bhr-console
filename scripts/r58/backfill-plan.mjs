// Repair 58 — backfill PLAN (read-only): match real billing_events to the Part A search result (no Paperless call).
// A value is used only when the document number AND the amount before VAT (agorot) both match. Writes out/backfill-plan.json.
import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const docs = JSON.parse(readFileSync(new URL('./out/a-search.json', import.meta.url), 'utf8')).documents.filter((d) => d.sClientID)
const byKey = new Map(docs.map((d) => [d.sInvoiceType + ':' + d.sDocNumber, d]))
const r = await sql(`select e.id, e.invoice_number, e.receipt_number, round(e.amount*100)::bigint ag, t.client_name, c.paperless_client_id pid
  from billing_events e join transactions t on t.id=e.transaction_id left join clients c on c.id=t.client_id
  where (e.invoice_number is not null or e.receipt_number is not null) and t.client_name not like '[TEST-%'`)
const plan = []
for (const e of r.body) {
  for (const [kind, num, type, col] of [['bill', e.invoice_number, 'Bill', 'paperless_tax_confirm'], ['receipt', e.receipt_number, 'InvoiceReceipt', 'paperless_receipt_tax_confirm']]) {
    if (!num) continue
    const d = byKey.get(type + ':' + String(num).trim())
    if (!d) continue
    const amountOk = Number(d.iAmount100) === Number(e.ag)
    const clientOk = !e.pid || e.pid === d.sClientID
    plan.push({ id: e.id, kind, col, num, client: e.client_name, ag: Number(e.ag), doc_ag: d.iAmount100, amountOk, clientOk, tax: d.sTaxConfirm ?? null })
  }
}
writeFileSync(new URL('./out/backfill-plan.json', import.meta.url), JSON.stringify(plan, null, 1))
for (const p of plan) console.log(p.kind.padEnd(8), p.num, p.client.slice(0, 22).padEnd(22), p.ag, p.doc_ag, 'amt=' + p.amountOk, 'client=' + p.clientOk, p.tax ?? '—')
