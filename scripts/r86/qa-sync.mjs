// Repair 86 — the REAL paperless-expenses handler against a MOCK Paperless + an in-memory store (no Paperless call, no DB write):
// new_documents (new / none / over 100 / removed), iCode 5, empty answer, double click, the cron-visible fields unchanged.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { check, summary } from './lib.mjs'
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const file = `${tmp}/r86-handler.bundle.mjs`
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
  const A = doc('a', '2026-10-02', 194915, 35085, '[TEST-R86] עומר'), B = doc('b', '2026-11-03', 10000, 1800, '[TEST-R86] ספק')
  const r = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [A, B] }), calls))
  check('new documents listed, newest first, with the agreed fields', JSON.stringify(r.json.new_documents) === JSON.stringify([{ paperless_doc_id: 'b', doc_date: '2026-11-03', supplier: '[TEST-R86] ספק', doc_number: 'B', amount_total: '118.00' }, { paperless_doc_id: 'a', doc_date: '2026-10-02', supplier: '[TEST-R86] עומר', doc_number: 'A', amount_total: '2300.00' }]), JSON.stringify(r.json.new_documents))
  check('one Paperless call; the previous fields are all still there', calls.length === 1 && ['ok', 'status', 'finished_at', 'fetched', 'inserted', 'updated', 'removed', 'window'].every((k) => k in r.json))
  check('the run row does not store the list', !('new_documents' in st.s.runs[0]) && st.s.runs[0].inserted === 2)
  const r2 = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [A, B] }), calls))
  check('same answer again → nothing new', r2.json.ok && r2.json.inserted === 0 && r2.json.new_documents.length === 0 && r2.json.fetched === 2)
  const r3 = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [A] }), calls))
  check('deleted in Paperless → removed 1, nothing new', r3.json.removed === 1 && r3.json.new_documents.length === 0)
  const r4 = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [A, B] }), calls))
  check('a document that came back is restored, not "new"', r4.json.inserted === 0 && r4.json.new_documents.length === 0 && st.s.rows.get('api|b').removed_at === null)
}
{
  const st = mem(), calls = []
  const r = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: Array.from({ length: 130 }, (_, i) => doc('x' + i, '2026-10-' + String(1 + (i % 28)).padStart(2, '0'), 100, 18, 'x')) }), calls))
  check('130 new → list of 100, inserted 130, all 130 stored', r.json.new_documents.length === 100 && r.json.inserted === 130 && st.s.rows.size === 130)
}
{
  const st = mem(), calls = []
  const r = await H.handle({ action: 'sync' }, deps(st, () => { throw new PErr(5, 'busy') }, calls))
  check('iCode 5 → code busy, no list, one call, no retry', !r.json.ok && r.json.code === 'busy' && !r.json.new_documents && calls.length === 1)
  const e = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [] }), calls))
  check('empty answer → error, nothing marked removed', !e.json.ok && e.json.code === 'empty' && !e.json.new_documents)
}
{
  const st = mem(), calls = []
  let release; const gate = new Promise((r) => { release = r })
  const first = H.handle({ action: 'sync' }, deps(st, async () => { await gate; return { documents: [doc('a', '2026-10-02', 100, 18, 'x')] } }, calls))
  await new Promise((r) => setTimeout(r, 20))
  const second = await H.handle({ action: 'sync' }, deps(st, () => ({ documents: [] }), calls))
  release(); const f = await first
  check('double click: the second is refused, ONE Paperless call', second.json.code === 'running' && f.json.ok && calls.length === 1)
}
summary()
