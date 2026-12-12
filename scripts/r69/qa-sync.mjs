// Repair 69 — the REAL paperless-expenses handler (supabase/functions/paperless-expenses/handler.ts) against a MOCK
// Paperless search and an in-memory store. No Paperless call, no DB write.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { check, summary } from './lib.mjs'
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const file = `${tmp}/r69-handler.bundle.mjs`
await build({ input: resolve('supabase/functions/paperless-expenses/handler.ts'), platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' })
const H = await import(pathToFileURL(file).href + '?t=' + Date.now())
class PErr extends Error { constructor(iCode, m) { super(m); this.iCode = iCode } }
const mem = () => {
  const s = { rows: new Map(), runs: [] }
  return {
    s,
    existing: async () => [...s.rows.values()].map((r) => ({ id: r.id, paperless_doc_id: r.paperless_doc_id, doc_date: r.doc_date, removed_at: r.removed_at, source: r.source })),
    upsert: async (rows) => { for (const r of rows) { const old = s.rows.get(r.dedupe_key); s.rows.set(r.dedupe_key, { id: old?.id ?? 'id-' + r.paperless_doc_id, ...r }) } },
    markRemoved: async (ids, at) => { for (const r of s.rows.values()) if (ids.includes(r.id)) r.removed_at = at },
    startRun: async (r) => { const id = 'run' + s.runs.length; s.runs.push({ id, status: 'running', started_at: new Date().toISOString(), ...r }); return id },
    finishRun: async (id, r) => Object.assign(s.runs.find((x) => x.id === id), r),
    lastRun: async () => s.runs[s.runs.length - 1] ?? null,
    running: async () => s.runs.some((r) => r.status === 'running'),
  }
}
const doc = (id, dt, ex, vat, sup) => ({ sDocumentID: id, dt: dt + 'T00:00:00', sDocNumber: id.toUpperCase(), iAmount100: ex, iVAT100: vat, sSupplierID: 's-' + id, sSupplierName: sup, sTagName: 'משרדיות', aItems: [] })
const deps = (store, search, calls) => ({ store, userId: 'u1', now: () => new Date('2026-12-12T10:00:00Z'), errorOf: (e) => (e instanceof PErr ? { message: e.message, iCode: e.iCode } : null),
  search: async (b) => { calls.push(b); return search(b) } })

{
  const st = mem(), calls = []
  const r = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [doc('a', '2026-10-02', 194915, 35085, '[TEST-R69] עומר'), doc('b', '2026-11-03', 10000, 1800, '[TEST-R69] ספק')] }), calls))
  check('sync: ok, 2 fetched, 2 inserted', r.json.ok && r.json.fetched === 2 && r.json.inserted === 2, JSON.stringify(r.json))
  check('sync: exactly ONE Paperless call, iDocType 1, window 01/01/2026 → today', calls.length === 1 && calls[0].iDocType === 1 && calls[0].dtStart === '2026-01-01T00:00:00' && calls[0].dtEnd === '2026-12-12T23:59:59')
  check('sync: amounts incl. VAT stored as decimals', st.s.rows.get('api|a').amount_total === '2300.00' && st.s.rows.get('api|a').vat === '350.85')
  check('sync: run row ok', st.s.runs[0].status === 'ok' && st.s.runs[0].inserted === 2)
  const r2 = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [doc('a', '2026-10-02', 194915, 35085, '[TEST-R69] עומר')] }), calls))
  check('re-sync: b no longer in Paperless → removed_at set (not deleted); a updated', r2.json.removed === 1 && r2.json.updated === 1 && !!st.s.rows.get('api|b').removed_at && st.s.rows.size === 2)
  const r3 = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [doc('a', '2026-10-02', 194915, 35085, 'x'), doc('b', '2026-11-03', 10000, 1800, 'y')] }), calls))
  check('re-sync: b back → restored (removed_at null)', r3.json.ok && st.s.rows.get('api|b').removed_at === null)
  const s = await H.handle({ action: 'status' }, deps(st, () => { throw new Error('no call') }, calls))
  check('status: the last run, no Paperless call', s.json.ok && s.json.last.status === 'ok' && calls.length === 3)
}
{
  const st = mem(), calls = []
  const r = await H.handle({ action: 'sync' }, deps(st, () => { throw new PErr(5, 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות') }, calls))
  check('API error iCode 5 → busy, Hebrew message, nothing stored, run = error', !r.json.ok && r.json.code === 'busy' && r.json.error === 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות' && st.s.rows.size === 0 && st.s.runs[0].status === 'error')
  const r2 = await H.handle({ action: 'sync' }, deps(st, () => { throw new TypeError('fetch failed') }, calls))
  check('network failure → generic Hebrew message, no retry (one call each)', !r2.json.ok && /לא ניתן להתחבר לפייפרלס/.test(r2.json.error) && calls.length === 2)
}
{
  const st = mem(), calls = []
  await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [doc('a', '2026-10-02', 100, 18, 'x')] }), calls))
  const r = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [] }), calls))
  check('empty answer never marks stored documents removed', !r.json.ok && r.json.code === 'empty' && st.s.rows.get('api|a').removed_at === null)
  const clientDocs = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [{ sDocumentID: 'c', dt: '2026-10-02T00:00:00', sClientID: 'k', sInvoiceType: 'Bill', iAmount100: 5 }] }), calls))
  check('client documents (bills/receipts) are ignored, never stored', clientDocs.json.code === 'empty' && !st.s.rows.has('api|c'))
}
{
  const st = mem(), calls = []
  st.s.runs.push({ id: 'r', status: 'running', started_at: new Date().toISOString() })
  const r = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [] }), calls))
  check('double click while a sync runs → refused, no Paperless call', !r.json.ok && r.json.code === 'running' && calls.length === 0)
  const u = await H.handle({ action: 'nope' }, deps(st, () => ({}), calls))
  check('unknown action → 400', u.status === 400)
}
summary()
