// Repair 45 — browser side of the Paperless issue flow. ONE function per user click (D8: no polling, no
// automatic retries). Every call goes to the paperless-invoice edge function; the API key never reaches the browser.
import { supabase } from '@/lib/supabase'
import { pdfDownloadName } from '@/lib/paperlessBill'

export type InvoiceAction = 'preview' | 'issue' | 'reconcile' | 'fetch_pdf' | 'refresh_allocation'

export type PreviewData = {
  preview_url: string
  expected_number: string | null
  item_line: string
  amount_agorot: number
  vat_agorot: number
}
export type IssueData = { invoice_number: string; invoice_date: string; document_id?: string | null; pdf_path: string | null; pdf_message: string | null; tax_confirm?: string | null; allocation_missing?: boolean }
export type ReconcileMatch = { document_id: string | null; number: string; date: string | null; amount_agorot: number; vat_agorot: number; url: string | null; tax_confirm?: string | null }

export type InvoiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string; iCode?: number | null }

const BUCKET = 'paperless-invoices'
const NETWORK_ERROR = 'לא התקבלה תשובה מהשרת. ייתכן שהפעולה בוצעה — רענן את הדף ובדוק את מצב השורה לפני כל ניסיון נוסף.'

/** Calls the edge function. Never throws: network / non-2xx become `{ ok:false, code:'network' | 'http' }`. */
export async function callPaperlessInvoice<T = Record<string, unknown>>(
  body: { action: InvoiceAction; event_id: string } & Record<string, unknown>,
  timeoutMs = body.action === 'issue' ? 120000 : 60000,
): Promise<InvoiceResult<T>> {
  const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), timeoutMs))
  let res
  try {
    res = await Promise.race([supabase.functions.invoke('paperless-invoice', { body }), timeout])
  } catch {
    return { ok: false, code: 'network', error: NETWORK_ERROR }
  }
  if (res === 'timeout') return { ok: false, code: 'network', error: NETWORK_ERROR }
  if (res.error) {
    // 401 / 403 / 500 — never leak internals; a 403 means the user is not an admin.
    const status = (res.error as { context?: { status?: number } }).context?.status
    return { ok: false, code: status === 403 ? 'forbidden' : 'http', error: status === 403 ? 'הפקה בפייפרלס זמינה למנהל המערכת בלבד' : 'שגיאה בשרת — נסה שוב בעוד כמה דקות' }
  }
  const d = res.data as ({ ok?: boolean; code?: string; error?: string; iCode?: number | null } & Record<string, unknown>) | null
  if (!d?.ok) return { ok: false, code: d?.code ?? 'unknown', error: d?.error ?? 'שגיאה בשרת — נסה שוב בעוד כמה דקות', iCode: d?.iCode ?? null }
  return { ok: true, data: d as unknown as T }
}

/**
 * Short-lived signed URL (admin read policy on the private bucket) → the PDF is fetched and saved under the proper
 * Hebrew name. (Storage's own `download` option percent-encodes the file name, so the bytes go through a blob link.)
 */
export async function downloadStoredInvoice(pdfPath: string, invoiceNumber: string, clientName: string): Promise<string | null> {
  const failMsg = 'לא ניתן להוריד את הקובץ — נסה שוב'
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(pdfPath, 120)
  if (error || !data?.signedUrl) return failMsg
  try {
    const res = await fetch(data.signedUrl)
    if (!res.ok) return failMsg
    const url = URL.createObjectURL(new Blob([await res.blob()], { type: 'application/pdf' }))
    const a = document.createElement('a')
    a.href = url
    a.download = pdfDownloadName(invoiceNumber, clientName)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 15000)
    return null
  } catch {
    return failMsg
  }
}
