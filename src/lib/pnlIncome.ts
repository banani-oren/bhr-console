// Repair 78 — Paperless INCOME documents for the P&L (pure; shared with the pnl-sync edge fn by sync:edge).
// Income in עידית's books = tax documents by document date, before VAT: חשבונית מס/קבלה (InvoiceReceipt) + חשבונית מס
// (Invoice) − חשבונית זיכוי (Refund, negative in Paperless). A חשבון עסקה (Bill) is not a tax document and a קבלה (Receipt)
// only records a payment — both are stored (type kept) but NEVER counted. Verified on the stored 06–11/2026 search
// (2026-12-16): Σ by month equals עידית's "הכנסות ממתן שירותים" to the shekel (e.g. 10/2026 45,429.66 − 9,900 = 35,530).

export const INCOME_SYNC_FROM = '2026-01-01'
/** the Paperless sInvoiceType values that are income */
export const INCOME_TYPES = ['InvoiceReceipt', 'Invoice', 'Refund'] as const
export const INCOME_TYPE_LABEL: Record<string, string> = {
  InvoiceReceipt: 'חשבונית מס/קבלה', Invoice: 'חשבונית מס', Refund: 'חשבונית זיכוי', Bill: 'חשבון עסקה', Receipt: 'קבלה',
}
export const countsAsIncome = (docType: string) => (INCOME_TYPES as readonly string[]).includes(docType)

export type PaperlessIncomeDoc = {
  sDocumentID?: string; dt?: string; sDocNumber?: string; iAmount100?: number; iVAT100?: number; sClientID?: string; sClientName?: string
  bClosed?: boolean; sInvoiceType?: string; aItems?: { sDesc?: string; iCount?: number; iPrice?: number }[]
}
export type PaperlessIncomeRow = {
  paperless_doc_id: string; doc_type: string; doc_number: string | null; doc_date: string; client_id: string | null; client_name: string | null
  amount_ex_vat: number; vat: number | null; closed: boolean | null; items: { desc: string; count: number | null; price: number | null }[] | null
}

/** A CLIENT document (sClientID) of a known type → a row; expense documents (no client) and unknown shapes → null. */
export function mapIncomeDoc(d: PaperlessIncomeDoc): PaperlessIncomeRow | null {
  if (!d?.sDocumentID || !d.sClientID || !d.sInvoiceType || !d.dt || typeof d.iAmount100 !== 'number') return null
  if (!/^\d{4}-\d{2}-\d{2}/.test(d.dt)) return null
  return {
    paperless_doc_id: d.sDocumentID, doc_type: d.sInvoiceType, doc_number: d.sDocNumber ?? null, doc_date: d.dt.slice(0, 10),
    client_id: d.sClientID, client_name: d.sClientName ?? null,
    amount_ex_vat: Math.round(d.iAmount100) / 100, vat: typeof d.iVAT100 === 'number' ? Math.round(d.iVAT100) / 100 : null,
    closed: typeof d.bClosed === 'boolean' ? d.bClosed : null,
    items: Array.isArray(d.aItems) ? d.aItems.map((i) => ({ desc: String(i.sDesc ?? ''), count: i.iCount ?? null, price: typeof i.iPrice === 'number' ? i.iPrice / 100 : null })) : null,
  }
}
