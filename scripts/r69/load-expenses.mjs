// Repair 69 E — load the Paperless expense documents: ONE documents.search {iDocType 1, 01/01/2026 → today} (read-only),
// raw answer saved to scripts/r69/out/ (git-ignored). Then the SAME mapping + sync plan as the edge function, applied with
// the service role, and a paperless_expense_syncs row.
//   node scripts/r69/load-expenses.mjs --fetch            → the one call, saved
//   node scripts/r69/load-expenses.mjs --apply <file>     → map + upsert from the saved answer (no Paperless call)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { call } from '../paperless-probe/_http.mjs'
import { svc } from './lib.mjs'
import { M } from './bundle.mjs'
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const window = { from: M.EXPENSE_SYNC_FROM, to: today }
if (process.argv.includes('--fetch')) {
  const body = { iDocType: 1, dtStart: `${window.from}T00:00:00`, dtEnd: `${window.to}T23:59:59` }
  const r = await call('PUT', '/api/documents/search', body)
  mkdirSync('scripts/r69/out', { recursive: true })
  const f = `scripts/r69/out/expenses-${Date.now()}.json`
  writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), body, status: r.status, json: r.json ?? r.text }, null, 1))
  console.log(new Date().toISOString(), r.status, 'docs', r.json?.documents?.length ?? 'n/a', '→', f)
  if (!r.json?.documents) console.log(String(r.text).slice(0, 300))
}
const fi = process.argv.indexOf('--apply')
if (fi > 0) {
  const raw = JSON.parse(readFileSync(process.argv[fi + 1], 'utf8'))
  const docs = raw.json.documents
  const rows = docs.map(M.mapExpenseDoc).filter(Boolean)
  console.log('documents', docs.length, '→ expense rows', rows.length, 'skipped', docs.length - rows.length)
  const { data: existing, error } = await svc.from('paperless_expenses').select('id, paperless_doc_id, doc_date, removed_at, source')
  if (error) throw error
  const plan = M.planExpenseSync(existing, rows, { from: window.from, to: raw.body.dtEnd.slice(0, 10) })
  const run = (await svc.from('paperless_expense_syncs').insert({ window_from: window.from, window_to: raw.body.dtEnd.slice(0, 10), fetched: rows.length }).select('id').single()).data
  const now = new Date().toISOString()
  for (let i = 0; i < plan.upsert.length; i += 500) {
    const { error: e } = await svc.from('paperless_expenses').upsert(plan.upsert.slice(i, i + 500).map((r) => ({ ...r, synced_at: now, removed_at: null })), { onConflict: 'dedupe_key' })
    if (e) throw e
  }
  if (plan.remove.length) await svc.from('paperless_expenses').update({ removed_at: now }).in('id', plan.remove)
  await svc.from('paperless_expense_syncs').update({ status: 'ok', finished_at: now, inserted: plan.inserted, updated: plan.updated, removed: plan.remove.length }).eq('id', run.id)
  console.log('inserted', plan.inserted, 'updated', plan.updated, 'removed', plan.remove.length)
}
