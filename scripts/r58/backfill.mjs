// Repair 58 — backfill the allocation numbers from the Part A search result ONLY (no Paperless call).
// Rule: same document type + number AND the event's console client is linked to the SAME Paperless card as the document.
// (Amount is not required: Paperless adds roundings (+17 agorot) and one document can cover several events.) Only empty
// columns are filled; documents without sTaxConfirm (≤ ₪5,000) write nothing. Writes as the service role (audit: "מערכת").
import { readFileSync, writeFileSync } from 'node:fs'
import { sql } from './lib.mjs'
const docs = JSON.parse(readFileSync(new URL('./out/a-search.json', import.meta.url), 'utf8')).documents.filter((d) => d.sClientID)
const byKey = new Map(docs.map((d) => [d.sInvoiceType + ':' + d.sDocNumber, d]))
const r = await sql(`select e.id, e.invoice_number, e.receipt_number, e.paperless_tax_confirm, e.paperless_receipt_tax_confirm, t.client_name, c.paperless_client_id pid
  from billing_events e join transactions t on t.id=e.transaction_id left join clients c on c.id=t.client_id
  where (e.invoice_number is not null or e.receipt_number is not null) and t.client_name not like '[TEST-%'`)
const done = [], skipped = []
for (const e of r.body) {
  for (const [num, type, col, cur] of [[e.invoice_number, 'Bill', 'paperless_tax_confirm', e.paperless_tax_confirm], [e.receipt_number, 'InvoiceReceipt', 'paperless_receipt_tax_confirm', e.paperless_receipt_tax_confirm]]) {
    if (!num) continue
    const d = byKey.get(type + ':' + String(num).trim())
    if (!d || !d.sTaxConfirm) continue
    if (!e.pid || e.pid !== d.sClientID) { skipped.push({ id: e.id, num, client: e.client_name, why: e.pid ? 'different Paperless card' : 'client not linked' }); continue }
    if (cur) continue
    if (!/^\d{9,40}$/.test(d.sTaxConfirm)) { skipped.push({ id: e.id, num, why: 'unexpected format' }); continue }
    const u = await sql(`update billing_events set ${col} = '${d.sTaxConfirm}' where id = '${e.id}' and ${col} is null returning id`)
    done.push({ id: e.id, col, num, client: e.client_name, tax: d.sTaxConfirm, ok: Array.isArray(u.body) && u.body.length === 1 })
  }
}
writeFileSync(new URL('./out/backfill-done.json', import.meta.url), JSON.stringify({ done, skipped }, null, 1))
console.log('written', done.filter((x) => x.ok).length, 'failed', done.filter((x) => !x.ok).length)
for (const s of skipped) console.log('skipped', s.num, s.client, s.why)
