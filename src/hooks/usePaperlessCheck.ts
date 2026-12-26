// Repair 86 — THE Paperless expense check (one implementation): the /cashflow header button, "סנכרן מפייפרלס" in התאמת הוצאות and the
// automatic sync after an ingested forward all run through here. The state lives outside React, so two components (or a page the user
// left and came back to) share one busy flag and one last result. One run = at most ONE Paperless call; no retry, no polling.
import { useCallback, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RECON_INVALIDATE, RECON_KEYS, fetchPaperlessClock, syncPaperlessExpenses } from '@/lib/expenseReconData'
import { EC_KEYS, runEntryChecks } from '@/lib/entryChecksData'
import { callInvoiceMail } from '@/lib/invoiceMailData'
import { checkErrorText, cooldownMinutes } from '@/lib/paperlessCheck'
import type { NewExpenseDoc } from '@/lib/paperlessExpenses'

export type PaperlessCheckResult =
  | { ok: true; at: number; fetched: number; inserted: number; removed: number; documents: NewExpenseDoc[] }
  | { ok: false; at: number; error: string }
type State = { busy: boolean; result: PaperlessCheckResult | null; dialogOpen: boolean }

let state: State = { busy: false, result: null, dialogOpen: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; for (const f of listeners) f() }
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
const everySecond = (f: () => void) => { const t = setInterval(f, 1000); return () => clearInterval(t) }

export function usePaperlessCheck() {
  const qc = useQueryClient()
  const s = useSyncExternalStore(subscribe, () => state)
  const clockQ = useQuery({ queryKey: RECON_KEYS.paperlessClock, queryFn: fetchPaperlessClock })
  const lastCallAt = clockQ.data?.lastCallAt ?? null
  // re-renders only when the whole minute changes; reaches 0 on its own
  const waitMinutes = useSyncExternalStore(everySecond, () => cooldownMinutes(lastCallAt, Date.now()))

  const run = useCallback(async (source: 'click' | 'auto') => {
    if (state.busy) return
    const before = state.result
    set({ busy: true, result: null, dialogOpen: false }) // only a click opens the dialog, never an automatic sync
    const fail = (error: string) => set({ busy: false, result: { ok: false, at: Date.now(), error }, dialogOpen: source === 'click' })
    // the wait is checked on fresh data: another tab, or the P&L income sync, may have used the key since this page loaded
    try {
      const clock = await qc.fetchQuery({ queryKey: RECON_KEYS.paperlessClock, queryFn: fetchPaperlessClock, staleTime: 0 })
      if (cooldownMinutes(clock.lastCallAt, Date.now()) > 0) { set({ busy: false, result: before }); return }
    } catch {
      if (source === 'auto') set({ busy: false, result: before })
      else fail('בעיית תקשורת — נסה שוב')
      return
    }
    const r = await syncPaperlessExpenses()
    if (r.ok) set({ busy: false, result: { ok: true, at: Date.now(), fetched: r.fetched ?? 0, inserted: r.inserted ?? 0, removed: r.removed ?? 0, documents: r.new_documents ?? [] }, dialogOpen: source === 'click' })
    else fail(checkErrorText(r))
    for (const k of [...RECON_INVALIDATE, RECON_KEYS.paperlessClock]) void qc.invalidateQueries({ queryKey: k })
    // Repair 81: "בדיקת הזנות" re-runs on the synced documents (one call to entry-checks — it never calls Paperless)
    if (r.ok) void runEntryChecks('sync').then(() => { void qc.invalidateQueries({ queryKey: EC_KEYS.checks }); void qc.invalidateQueries({ queryKey: EC_KEYS.runs }) })
    // Repair 73: "again on the next sync" — Paperless's answers to forwards still pending (no Graph call when none is pending)
    void callInvoiceMail({ action: 'feedback' }, 60000).then(() => { void qc.invalidateQueries({ queryKey: ['invoice-mail'] }) })
  }, [qc])

  const res = s.result
  return {
    busy: s.busy, result: res, dialogOpen: s.dialogOpen, waitMinutes, lastOkAt: clockQ.data?.lastOkAt ?? null, clockLoaded: clockQ.isSuccess, run,
    closeDialog: useCallback(() => set({ dialogOpen: false }), []),
    /** the one-line answer next to "סנכרן מפייפרלס" */
    message: !res ? null : res.ok
      ? { ok: true, text: `עודכן מפייפרלס: ${res.fetched} מסמכים${res.inserted ? ` · ${res.inserted} חדשים` : ''}${res.removed ? ` · ${res.removed} נמחקו בפייפרלס` : ''}` }
      : { ok: false, text: res.error },
  }
}
