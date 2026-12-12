// Repair 73 C — today's REAL forwards: (1) invoice-mail-search 'feedback' (reads Paperless's answers, READ-ONLY on the mailbox;
// writes invoice_forwards.result), (2) ONE paperless-expenses sync, (3) the matcher → per row: supplier · amount · result · document.
// argv: --no-sync skips step 2.
import { mkdirSync, writeFileSync } from 'node:fs'
import { signIn, URL_, sql } from './lib.mjs'
const A = await signIn('admin')
const call = async (fn, body) => { const r = await fetch(`${URL_}/functions/v1/${fn}`, { method: 'POST', headers: { Authorization: `Bearer ${A.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return r.json() }
const fb = await call('invoice-mail-search', { action: 'feedback' })
console.log('feedback', JSON.stringify({ ok: fb.ok, updated: fb.updated, ingested: fb.ingested, pending: fb.pending, code: fb.code }))
if (!process.argv.includes('--no-sync')) {
  const s = await call('paperless-expenses', { action: 'sync' })
  console.log('paperless sync', JSON.stringify({ ok: s.ok, fetched: s.fetched, inserted: s.inserted, updated: s.updated, removed: s.removed, code: s.code, error: s.error }))
}
const rows = (await sql(`select f.created_at, f.result, f.result_detail, m.id mid, m.txn_date, m.description, m.amount from invoice_forwards f join finance_movements m on m.id = f.movement_id where f.created_at >= '2026-12-12' and f.created_at < '2026-12-13' and f.graph_status='sent' order by f.created_at`)).body
mkdirSync('scripts/r73/out', { recursive: true })
writeFileSync('scripts/r73/out/part-c.json', JSON.stringify(rows, null, 1))
for (const r of rows) console.log([r.description.trim(), r.txn_date, '₪' + r.amount, r.result, (r.result_detail?.files ?? []).filter((x) => x.reason !== 'signature').map((x) => x.name).join(',')].join(' · '))
