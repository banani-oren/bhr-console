// Repair 82 Part C.1 (Oren 19/12/2026: "הם תקינים. כל ספרה משנה לחלוטין את העסקה"): dismiss the Repair 81 findings he checked,
// remembered per document + check ("לא בעיה" stays across runs). Prints what was closed. --apply to write.
import { sql } from '../r76/lib.mjs'
const q = async (s) => { const r = await sql(s); if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body }
const REASON = 'לא בעיה — אורן 19/12/2026'
const targets = `(
  (c.check_code = 'duplicate' and e.supplier ilike 'telegram%' and e.doc_number in ('42561','942561')) or
  (c.check_code = 'duplicate' and e.supplier ilike 'perplexity%' and e.doc_number in ('32941','732941')) or
  (c.check_code = 'duplicate' and e.supplier like 'ביי מי%' and e.doc_number in ('63606','63612','18474','18519')) or
  (c.check_code = 'duplicate' and e.supplier like 'חניון מגדל שלום%' and e.doc_number = '601') or
  (c.check_code = 'amount_payment' and e.supplier like 'קרסו%' and e.doc_number in ('26018','25899')))`
const list = async () => q(`select c.id, c.check_code, c.severity, c.status, e.supplier, e.doc_number, e.doc_date, e.amount_total from entry_checks c join paperless_expenses e on e.id = c.paperless_expense_id where ${targets} order by c.check_code, e.supplier, e.doc_date`)
const rows = await list()
for (const r of rows) console.log(`${r.status.padEnd(9)} ${r.check_code.padEnd(14)} ${r.severity.padEnd(7)} ${r.supplier} · ${r.doc_number} · ${r.doc_date} · ₪${r.amount_total}`)
if (process.argv.includes('--apply')) {
  const oren = (await q(`select id from profiles where email = 'oren@banani-hr.com'`))[0].id
  const ids = rows.filter((r) => r.status === 'open').map((r) => `'${r.id}'`).join(',')
  if (ids) await q(`update entry_checks set status = 'dismissed', dismissed_reason = '${REASON}', dismissed_by = '${oren}', dismissed_at = now() where id in (${ids})`)
  console.log(`closed ${ids ? ids.split(',').length : 0}`)
  for (const r of await list()) console.log(`  → ${r.status} · ${r.supplier} · ${r.doc_number}`)
}
