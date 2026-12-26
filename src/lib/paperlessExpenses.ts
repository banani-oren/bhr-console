// Repair 69 — Paperless EXPENSE documents → rows of public.paperless_expenses (pure; shared with the paperless-expenses
// edge function by sync:edge). The console only READS Paperless: documents.search with iDocType 1 (= Expense).
// Verified 2026-12-12 (scripts/r69/a-probe.mjs): an expense document carries sDocumentID, dt, sDocNumber, iAmount100
// (BEFORE VAT, agorot, ILS), iVAT100 (absent = no VAT, e.g. a foreign supplier), sSupplierID, sSupplierName, sTagName
// (the expense account name, "שכירות" / "משרדיות" …), sCurrency + iAmountCurrency for a foreign-currency document, aItems
// (empty) and a presigned sURL (never stored). There is no ח"פ and no account code in the API answer.

export type PaperlessExpenseDoc = {
  sDocumentID?: string
  dt?: string
  sDocNumber?: string | null
  iAmount100?: number | null
  iVAT100?: number | null
  sSupplierID?: string | null
  sSupplierName?: string | null
  sTagName?: string | null
  sCurrency?: string | null
  iAmountCurrency?: number | null
  sClientID?: string | null
  sInvoiceType?: string | null
}

export type PaperlessExpenseRow = {
  source: 'api'
  paperless_doc_id: string
  period: string
  doc_date: string
  supplier: string
  supplier_ref: string | null
  doc_number: string | null
  account_name: string | null
  amount_total: string
  vat: string
  amount_ex_vat: string
  currency: string | null
  amount_currency: string | null
  dedupe_key: string
}

/** agorot → "1234.56" (no floating point) */
export const agToDec = (ag: number): string => {
  const neg = ag < 0
  const a = Math.abs(Math.round(ag))
  return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`
}

/** One expense document → a row; null when it is not an expense document (a client document, no id/date/supplier). */
export function mapExpenseDoc(d: PaperlessExpenseDoc): PaperlessExpenseRow | null {
  if (!d.sDocumentID || !d.dt || d.sClientID || d.sInvoiceType) return null
  const date = String(d.dt).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const ex = Math.round(Number(d.iAmount100 ?? 0))
  const vat = Math.round(Number(d.iVAT100 ?? 0))
  const foreign = d.sCurrency && d.sCurrency !== 'ILS' ? d.sCurrency : null
  return {
    source: 'api',
    paperless_doc_id: d.sDocumentID,
    period: date.slice(0, 7),
    doc_date: date,
    supplier: (d.sSupplierName ?? '').trim() || 'ספק לא ידוע',
    supplier_ref: d.sSupplierID ?? null,
    doc_number: d.sDocNumber ? String(d.sDocNumber) : null,
    account_name: d.sTagName ?? null,
    amount_total: agToDec(ex + vat),
    vat: agToDec(vat),
    amount_ex_vat: agToDec(ex),
    currency: foreign,
    amount_currency: foreign && d.iAmountCurrency != null ? agToDec(Number(d.iAmountCurrency)) : null,
    dedupe_key: `api|${d.sDocumentID}`,
  }
}

/** The sync window: from 01/01 of the first year we reconcile to today (one documents.search per sync). */
export const EXPENSE_SYNC_FROM = '2026-01-01'

/** Repair 86: a document that was not stored before this sync (shown to Oren after "בדוק מה חדש בפייפרלס"). */
export type NewExpenseDoc = Pick<PaperlessExpenseRow, 'paperless_doc_id' | 'doc_date' | 'supplier' | 'doc_number' | 'amount_total'>
export const NEW_DOCS_MAX = 100

/**
 * What one sync changes. A stored API row inside the window that Paperless no longer returns was deleted there →
 * `removed_at` (never deleted here: a decision may point to it). A row that comes back is restored.
 * Repair 86: newDocuments = the inserted ones, newest first, at most NEW_DOCS_MAX (`inserted` stays the true total).
 */
export function planExpenseSync(
  existing: { id: string; paperless_doc_id: string | null; doc_date: string; removed_at: string | null; source: string }[],
  fetched: PaperlessExpenseRow[],
  window: { from: string; to: string },
): { upsert: PaperlessExpenseRow[]; remove: string[]; restore: string[]; inserted: number; updated: number; newDocuments: NewExpenseDoc[] } {
  const seen = new Set(fetched.map((r) => r.paperless_doc_id))
  const known = new Map(existing.filter((e) => e.paperless_doc_id).map((e) => [e.paperless_doc_id as string, e]))
  const remove = existing.filter((e) => e.source === 'api' && e.paperless_doc_id && !seen.has(e.paperless_doc_id) && !e.removed_at
    && e.doc_date >= window.from && e.doc_date <= window.to).map((e) => e.id)
  const restore = fetched.map((r) => known.get(r.paperless_doc_id)).filter((e) => e && e.removed_at).map((e) => e!.id)
  const fresh = fetched.filter((r) => !known.has(r.paperless_doc_id))
  const inserted = fresh.length
  const newDocuments = [...fresh].sort((a, b) => b.doc_date.localeCompare(a.doc_date) || a.paperless_doc_id.localeCompare(b.paperless_doc_id)).slice(0, NEW_DOCS_MAX)
    .map(({ paperless_doc_id, doc_date, supplier, doc_number, amount_total }) => ({ paperless_doc_id, doc_date, supplier, doc_number, amount_total }))
  return { upsert: fetched, remove, restore, inserted, updated: fetched.length - inserted, newDocuments }
}
