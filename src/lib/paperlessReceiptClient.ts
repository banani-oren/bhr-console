// Repair 56 — browser side of the חשבונית מס/קבלה flow. ONE function per user click (no polling, no automatic retry).
// Repair 61: the console never issues a receipt — it links the "מסמך המשך" made in Paperless (link_search → link_confirm).
// Every Paperless call goes to the paperless-receipt edge function; the API key never reaches the browser.
import { supabase } from '@/lib/supabase'
import { receiptDownloadName } from '@/lib/paperlessReceipt'

export type ReceiptAction = 'link_search' | 'link_confirm' | 'fetch_pdf' | 'release' | 'refresh_allocation'
/** Repair 61: one candidate of link_search (the token is opaque — signed by the server over what Paperless returned). */
export type LinkCandidateView = {
  token: string
  number: string
  document_id: string | null
  date: string | null
  amount_agorot: number
  vat_agorot: number
  total_agorot: number
  tax_confirm: string | null
  exact: boolean
  from_bill: boolean
  has_pdf: boolean
}
export type LinkSearchData = {
  candidates: LinkCandidateView[]
  preselect: string | null
  total_agorot: number
  bill_closed: boolean | null
  bill_document_id: string | null
  message: string | null
}
export type ReceiptIssueData = {
  receipt_number: string
  receipt_date: string
  payment_date: string
  pdf_path: string | null
  pdf_message: string | null
  bill_document_id: string | null
  /** Repair 60 — the receipt's own Paperless sDocumentID ("פתח בפייפרלס") */
  document_id?: string | null
  /** Repair 58 — מספר הקצאה + the R2 guard flag (above ₪5,000 before VAT and none returned). */
  tax_confirm?: string | null
  allocation_missing?: boolean
  /** Repair 61 — bClosed of the bill as the link search saw it (true → the console marked it closed). */
  bill_closed?: boolean | null
  /** Repair 61 — the linked document's total (incl. VAT) differs from the event's expected total. */
  amount_mismatch?: boolean
}
export type ReceiptResult<T> = { ok: true; data: T } | { ok: false; code: string; error: string; iCode?: number | null }

const BUCKET = 'paperless-invoices'
const NETWORK_ERROR = 'לא התקבלה תשובה מהשרת. ייתכן שהפעולה בוצעה — רענן את הדף ובדוק את מצב השורה לפני כל ניסיון נוסף.'

/** Calls the edge function. Never throws: network / non-2xx become `{ ok:false }` with a Hebrew message. */
export async function callPaperlessReceipt<T = Record<string, unknown>>(
  body: { action: ReceiptAction; event_id: string } & Record<string, unknown>,
  timeoutMs = 60000,
): Promise<ReceiptResult<T>> {
  const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), timeoutMs))
  let res
  try {
    res = await Promise.race([supabase.functions.invoke('paperless-receipt', { body }), timeout])
  } catch {
    return { ok: false, code: 'network', error: NETWORK_ERROR }
  }
  if (res === 'timeout') return { ok: false, code: 'network', error: NETWORK_ERROR }
  if (res.error) {
    const status = (res.error as { context?: { status?: number } }).context?.status
    return { ok: false, code: status === 403 ? 'forbidden' : 'http', error: status === 403 ? 'הפקה בפייפרלס זמינה למנהל המערכת בלבד' : 'שגיאה בשרת — נסה שוב בעוד כמה דקות' }
  }
  const d = res.data as ({ ok?: boolean; code?: string; error?: string; iCode?: number | null } & Record<string, unknown>) | null
  if (!d?.ok) return { ok: false, code: d?.code ?? 'unknown', error: d?.error ?? 'שגיאה בשרת — נסה שוב בעוד כמה דקות', iCode: d?.iCode ?? null }
  return { ok: true, data: d as unknown as T }
}

/** Signed URL (admin read policy) → blob link named `חשבונית מס-קבלה <N> - <client>.pdf`. Returns a Hebrew error or null. */
export async function downloadStoredReceipt(pdfPath: string, receiptNumber: string, clientName: string): Promise<string | null> {
  const failMsg = 'לא ניתן להוריד את הקובץ — נסה שוב'
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(pdfPath, 120)
  if (error || !data?.signedUrl) return failMsg
  try {
    const res = await fetch(data.signedUrl)
    if (!res.ok) return failMsg
    const url = URL.createObjectURL(new Blob([await res.blob()], { type: 'application/pdf' }))
    const a = document.createElement('a')
    a.href = url
    a.download = receiptDownloadName(receiptNumber, clientName)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 15000)
    return null
  } catch {
    return failMsg
  }
}

/** "סגרתי בפייפרלס" (admin only, RPC). Returns a Hebrew error or null. */
export async function setBillClosedManually(eventId: string, closed: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('bhr_set_bill_closed_manually', { p_event_id: eventId, p_closed: closed })
  return error ? 'השמירה נכשלה — נסה שוב' : null
}

export type ReceiptSendResult = { sent: true; send_date?: string; to: string[]; saved_to_client?: string[]; save_warning?: string | null }
/** The thank-you e-mail (admin only). The server builds the subject + the one attachment and re-validates everything. */
export async function sendReceiptEmail(body: { event_id: string; to: string[]; body: string; upsell_key: string | null; save_to_client?: string[]; save_client_id?: string | null }): Promise<ReceiptResult<ReceiptSendResult>> {
  const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 120000))
  let res
  try {
    res = await Promise.race([supabase.functions.invoke('send-billing-email', { body: { ...body, kind: 'receipt' } }), timeout])
  } catch {
    return { ok: false, code: 'network', error: 'לא התקבלה תשובה מהשרת — בדוק את החיבור ונסה שוב' }
  }
  if (res === 'timeout') return { ok: false, code: 'network', error: 'לא התקבלה תשובה מהשרת — בדוק את החיבור ונסה שוב' }
  if (res.error) {
    const status = (res.error as { context?: { status?: number } }).context?.status
    return { ok: false, code: status === 403 ? 'forbidden' : 'http', error: status === 403 ? 'הפעולה זמינה למנהל המערכת בלבד' : 'שגיאה בשרת — נסה שוב בעוד כמה דקות' }
  }
  const d = res.data as ({ ok?: boolean; code?: string; error?: string } & Record<string, unknown>) | null
  if (!d?.ok) return { ok: false, code: d?.code ?? 'unknown', error: d?.error ?? 'שגיאה בשרת — נסה שוב בעוד כמה דקות' }
  return { ok: true, data: d as unknown as ReceiptSendResult }
}
