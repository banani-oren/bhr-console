// Repair 86 (Oren 26/12/2026) — "בדוק מה חדש בפייפרלס": the pure rules of the button and its result dialog (`npm run test:paperless-check`).
// Paperless allows about ONE data call per 7 minutes per key, shared by all endpoints → the wait counts from the latest call of any kind.
import { EXPENSE_STATUS_LABEL, type ExpenseResult, type ReconResult } from './expenseMatch'

export const PAPERLESS_GAP_MS = 7 * 60_000
/** ms until Paperless may be called again (0 = now). A start time ahead of this computer's clock never waits more than the full gap. */
export function cooldownMs(lastCallAt: string | null | undefined, nowMs: number): number {
  const t = lastCallAt ? Date.parse(lastCallAt) : NaN
  if (Number.isNaN(t)) return 0
  return Math.min(PAPERLESS_GAP_MS, Math.max(0, t + PAPERLESS_GAP_MS - nowMs))
}
export const cooldownMinutes = (lastCallAt: string | null | undefined, nowMs: number) => Math.ceil(cooldownMs(lastCallAt, nowMs) / 60_000)
export const cooldownText = (minutes: number) => `אפשר לבדוק שוב בעוד ${minutes} דק׳`

export const BUSY_TEXT = 'פייפרלס עמוסה כרגע. אפשר לנסות שוב בעוד כ-7 דקות'
export const checkErrorText = (r: { code?: string; error?: string }) => (r.code === 'busy' ? BUSY_TEXT : r.error ?? 'שגיאה')

export function resultTitle(count: number): string {
  if (count === 0) return 'אין מסמכים חדשים בפייפרלס'
  return count === 1 ? 'נמצא מסמך חדש אחד בפייפרלס' : `נמצאו ${count} מסמכים חדשים בפייפרלס`
}
export const nothingNewText = (fetched: number) =>
  `נבדקו ${fetched} מסמכים מ-01/01/2026 עד היום. אם העלית חשבונית ולא רואים אותה כאן, כדאי לבדוק בפייפרלס שהיא כבר נקלטה כהוצאה, ושהתאריך שלה הוא מ-2026 ולא עתידי.`
export const removedText = (count: number) => (count === 1 ? 'מסמך אחד נמחק בפייפרלס' : `${count} מסמכים נמחקו בפייפרלס`)

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
export type DocOutcome = { text: string; status: ExpenseResult['status']; target: Record<string, string> }
/** "מצב" of one document + where its row leads — read off the matcher's own result, never a second matching rule. */
export function docOutcome(result: ReconResult, expenseId: string): DocOutcome | null {
  const x = result.expenses.find((r) => r.e.id === expenseId)
  if (!x) return null
  const ids = new Set(x.movementIds)
  const pays = result.movements.filter((r) => ids.has(r.m.id)).sort((a, b) => a.m.txn_date.localeCompare(b.m.txn_date))
  const pay = pays[0]
  const text = x.status === 'matched' && pay ? `הותאם לתשלום מ-${dmy(pay.m.txn_date)}${pays.length > 1 ? ` ועוד ${pays.length - 1}` : ''}`
    : x.status === 'suggested' ? 'התאמה מוצעת, ממתינה לאישור שלך'
    : EXPENSE_STATUS_LABEL[x.status]
  // a matched charge is hidden by "רק מה שחסר" → show=all shows it for this visit (the saved preference is not touched)
  const target: Record<string, string> = pay
    ? { rm: pay.m.txn_date.slice(0, 7), row: pay.m.id, ...(x.status === 'matched' ? { show: 'all' } : {}) }
    : { rm: x.e.doc_date.slice(0, 7), doc: x.e.id }
  return { text, status: x.status, target }
}
