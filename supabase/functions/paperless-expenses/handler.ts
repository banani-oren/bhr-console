// Repair 69 — paperless-expenses: load the Paperless EXPENSE documents into public.paperless_expenses (read-only on Paperless).
// POST { action: 'sync' } → ONE documents.search { iDocType: 1, 01/01/2026 → today } → map (paperlessExpenses.ts, shared
// with the browser + scripts) → upsert by dedupe_key; a stored document that Paperless no longer returns inside the window
// gets removed_at (never deleted). One run row per call. No retry, no polling: one click = one call (≈1 call / 7 min limit).
// Repair 86: the answer also carries new_documents (not stored before this run, newest first, ≤ 100) — additive, not logged.
// POST { action: 'status' } → the last run (no Paperless call).
// Dependency-injected (search + store) so scripts/r69/qa-sync.mjs runs THIS code against a MOCK Paperless.
import { EXPENSE_SYNC_FROM, mapExpenseDoc, planExpenseSync, type PaperlessExpenseDoc, type PaperlessExpenseRow } from './lib/paperlessExpenses.ts'

export type ExpenseStore = {
  existing(): Promise<{ id: string; paperless_doc_id: string | null; doc_date: string; removed_at: string | null; source: string }[]>
  upsert(rows: (PaperlessExpenseRow & { synced_at: string; removed_at: null })[]): Promise<void>
  markRemoved(ids: string[], at: string): Promise<void>
  startRun(r: { window_from: string; window_to: string; created_by: string }): Promise<string>
  finishRun(id: string, r: Record<string, unknown>): Promise<void>
  lastRun(): Promise<Record<string, unknown> | null>
  running(sinceIso: string): Promise<boolean>
}
export type Deps = {
  store: ExpenseStore
  search: (body: Record<string, unknown>) => Promise<{ documents?: PaperlessExpenseDoc[] }>
  userId: string
  now: () => Date
  /** Paperless errors → { message, iCode } (the real index passes PaperlessError's fields) */
  errorOf: (e: unknown) => { message: string; iCode: number | null } | null
}
const jerusalemDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d)

export async function handle(body: { action?: string } | null, deps: Deps): Promise<{ status: number; json: Record<string, unknown> }> {
  const action = body?.action ?? 'status'
  if (action === 'status') return { status: 200, json: { ok: true, last: await deps.store.lastRun() } }
  if (action !== 'sync') return { status: 400, json: { ok: false, error: 'פעולה לא מוכרת' } }
  const now = deps.now()
  // a double click while a sync runs (< 2 min) is refused — it would spend a second rate-limited call
  if (await deps.store.running(new Date(now.getTime() - 120000).toISOString())) return { status: 200, json: { ok: false, code: 'running', error: 'סנכרון כבר רץ — נסה שוב בעוד דקה' } }
  const window = { from: EXPENSE_SYNC_FROM, to: jerusalemDate(now) }
  const runId = await deps.store.startRun({ window_from: window.from, window_to: window.to, created_by: deps.userId })
  let docs: PaperlessExpenseDoc[]
  try {
    const r = await deps.search({ iDocType: 1, dtStart: `${window.from}T00:00:00`, dtEnd: `${window.to}T23:59:59` })
    docs = Array.isArray(r?.documents) ? r.documents : []
  } catch (e) {
    const pe = deps.errorOf(e)
    const error = pe?.message ?? 'לא ניתן להתחבר לפייפרלס כרגע — נסה שוב בעוד כמה דקות'
    await deps.store.finishRun(runId, { status: 'error', finished_at: deps.now().toISOString(), error })
    return { status: 200, json: { ok: false, code: pe?.iCode === 5 ? 'busy' : 'paperless', iCode: pe?.iCode ?? null, error } }
  }
  const rows = docs.map(mapExpenseDoc).filter((r): r is PaperlessExpenseRow => r !== null)
  // safety: an empty answer never marks the stored documents as removed
  if (rows.length === 0) {
    await deps.store.finishRun(runId, { status: 'error', finished_at: deps.now().toISOString(), fetched: 0, error: 'empty' })
    return { status: 200, json: { ok: false, code: 'empty', error: 'פייפרלס החזירה רשימה ריקה — הנתונים לא עודכנו' } }
  }
  const plan = planExpenseSync(await deps.store.existing(), rows, window)
  const at = deps.now().toISOString()
  await deps.store.upsert(plan.upsert.map((r) => ({ ...r, synced_at: at, removed_at: null })))
  if (plan.remove.length) await deps.store.markRemoved(plan.remove, at)
  const result = { status: 'ok', finished_at: at, fetched: rows.length, inserted: plan.inserted, updated: plan.updated, removed: plan.remove.length }
  await deps.store.finishRun(runId, result)
  return { status: 200, json: { ok: true, ...result, window, new_documents: plan.newDocuments } }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Supabase client (Deno import) is untyped here
type Db = { from: (t: string) => any }
export function supabaseStore(db: Db): ExpenseStore {
  const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data }
  return {
    existing: async () => must(await db.from('paperless_expenses').select('id, paperless_doc_id, doc_date, removed_at, source')),
    upsert: async (rows) => { for (let i = 0; i < rows.length; i += 500) must(await db.from('paperless_expenses').upsert(rows.slice(i, i + 500), { onConflict: 'dedupe_key' })) },
    markRemoved: async (ids, at) => { must(await db.from('paperless_expenses').update({ removed_at: at }).in('id', ids)) },
    startRun: async (r) => (must(await db.from('paperless_expense_syncs').insert(r).select('id').single()) as { id: string }).id,
    finishRun: async (id, r) => { must(await db.from('paperless_expense_syncs').update(r).eq('id', id)) },
    lastRun: async () => ((must(await db.from('paperless_expense_syncs').select('*').order('started_at', { ascending: false }).limit(1)) as Record<string, unknown>[])[0] ?? null),
    running: async (since) => ((must(await db.from('paperless_expense_syncs').select('id').eq('status', 'running').gte('started_at', since)) as unknown[]).length > 0),
  }
}
