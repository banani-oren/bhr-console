// Repair 56 — the חשבונית מס/קבלה actions of one billing event, rendered in the "מספר חשבונית מס קבלה" cell of דוחות חיוב
// AND under the receipt input of TransactionDialog's BillingEventRow (one implementation, like PaperlessEventActions for the bill).
//  admin:  "קשר חשבונית מס/קבלה" (Repair 61: the receipt is a "מסמך המשך" made in Paperless — the console links it, never
//          issues it; a legacy 'unknown' / stale row opens the same dialog) / PDF / "הורד" (no stored PDF) / "שלח ללקוח" / "בטל הפקה" +
//          the amber "לסגור בפייפרלס" marker (bill not marked closed) + "נשלח ללקוח ב-dd/MM/yyyy".
//  מנהלה:  a passive "ממתין להפקת חשבונית מס/קבלה" when money arrived on an invoiced row with no receipt. Recruiters: nothing.
// The host opens the receipt dialog right after a payment date is saved by bumping `openIssueSignal`.
import { Fragment, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Ban, ExternalLink, FileDown, Link2, SearchCheck, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { allocationMissing, buildItemLine, chargeTypeOf, isStaleIssuing } from '@/lib/paperlessBill'
import { LINK_RECEIPT_LABEL, RECEIPT_CONTINUATION_TITLE, awaitsReceipt, billNotClosed, linkEligibility, paperlessBillLink } from '@/lib/paperlessReceipt'
import { callPaperlessReceipt, downloadStoredReceipt, setBillClosedManually } from '@/lib/paperlessReceiptClient'
import { useReceiptSends, RECEIPT_SENDS_KEY } from '@/hooks/useReceiptSends'
import { jerusalemDmy } from '@/lib/emailLog'
import PaperlessReceiptDialog from '@/components/PaperlessReceiptDialog'
import { AllocationRowAction } from '@/components/AllocationNumber'
import SendReceiptEmailDialog from '@/components/SendReceiptEmailDialog'
import { toAgorot } from '@/lib/finance'
import type { PaperlessActionDeal, PaperlessLink } from '@/components/PaperlessEventActions'
import { cn } from '@/lib/utils'

export type ReceiptActionEvent = {
  id: string
  transaction_id: string
  event_index: number
  amount: number | string
  advance_applied: number | string | null
  status: string
  invoice_number: string | null
  receipt_number: string | null
  payment_date?: string | null
  paperless_document_id?: string | null
  paperless_receipt_status?: 'issuing' | 'issued' | 'failed' | 'unknown' | null
  paperless_receipt_started_at?: string | null
  paperless_receipt_pdf_path?: string | null
  paperless_receipt_error?: string | null
  paperless_bill_closed_manually_at?: string | null
  /** Repair 58 — מספר הקצאה of the חשבונית מס/קבלה */
  paperless_receipt_tax_confirm?: string | null
  /** Repair 60 — Paperless sDocumentID of the receipt ("פתח בפייפרלס") */
  paperless_receipt_document_id?: string | null
}

const jerusalemToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

export default function PaperlessReceiptActions({
  role, event, deal, link, siblings, onChanged, onError, showLabels = false, openIssueSignal = 0, allocationRow = false,
}: {
  role: string | null | undefined
  event: ReceiptActionEvent
  deal: PaperlessActionDeal
  link: PaperlessLink
  siblings: { amount: number | string; status: string; advance_applied?: number | string | null }[]
  /** Kept for the hosts; the link rule (Repair 61) is not limited to גיוס. */
  serviceName: string | null
  onChanged: () => void | Promise<unknown>
  onError?: (msg: string | null) => void
  showLabels?: boolean
  /** Bumped by the host after it saved a payment date on an invoiced row → opens the receipt dialog ("מסמך המשך", admin only). */
  openIssueSignal?: number
  /** Repair 60: דוחות חיוב passes true → "רענן מספר הקצאה" + "פתח בפייפרלס" while a console-issued receipt has no value. */
  allocationRow?: boolean
}) {
  const isAdmin = role === 'admin'
  const qc = useQueryClient()
  const { data: sends } = useReceiptSends(isAdmin)
  const [dlgOpen, setDlgOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  const [sendNumber, setSendNumber] = useState<string | null>(null)
  const [sendAcked, setSendAcked] = useState(false) // Repair 58: already confirmed in the success step
  const [releaseOpen, setReleaseOpen] = useState(false)
  const [closeOpen, setCloseOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const lastSignal = useRef(openIssueSignal)

  useEffect(() => {
    if (!isAdmin || openIssueSignal === lastSignal.current) return
    lastSignal.current = openIssueSignal
    if (openIssueSignal > 0) setDlgOpen(true)
  }, [openIssueSignal, isAdmin])

  const awaiting = awaitsReceipt({ status: event.status, invoice_number: event.invoice_number, receipt_number: event.receipt_number, payment_date: event.payment_date ?? null })
  if (role === 'administration') {
    return awaiting && event.paperless_receipt_status !== 'issued'
      ? <div className="mt-1 text-[10px] leading-tight text-amber-800" data-testid="receipt-awaiting-label">ממתין להפקת חשבונית מס/קבלה</div>
      : null
  }
  if (!isAdmin) return null

  const changed = async () => {
    await onChanged()
    await Promise.all(['billing_events_dashboard', 'billing_reports_deals', 'billing_events', ...RECEIPT_SENDS_KEY].map((k) => qc.invalidateQueries({ queryKey: [k] })))
  }

  const st = event.paperless_receipt_status ?? null
  const stale = isStaleIssuing(st, event.paperless_receipt_started_at)
  const hasReceipt = !!(event.receipt_number ?? '').trim()
  const needsCheck = !hasReceipt && (st === 'unknown' || stale)
  const nonCancelled = siblings.filter((s) => s.status !== 'cancelled')
  const chargeType = chargeTypeOf({ amount: event.amount, advance_applied: event.advance_applied }, nonCancelled)
  const elig = linkEligibility({
    isAdmin, event: { ...event, payment_date: event.payment_date ?? null }, deal,
    clientPaperlessId: link?.paperless_client_id ?? null, today: jerusalemToday(),
  })
  const cf = deal.custom_fields ?? {}
  const posNo = String(cf.position_number ?? '').trim()
  const candNo = String(cf.candidate_number ?? '').trim()
  const itemLine = posNo && candNo ? buildItemLine(posNo, candNo, chargeType) : ''
  // Repair 61: the link action is offered on every invoiced row without a receipt (the payment date is optional — the
  // document date fills it); the payment-date trigger is unchanged.
  const showIssue = event.status !== 'cancelled' && !!(event.invoice_number ?? '').trim() && !hasReceipt && !needsCheck && st !== 'issued'
  const issueTitle = elig.ok ? RECEIPT_CONTINUATION_TITLE + ' — ' + LINK_RECEIPT_LABEL : elig.reason
  const issued = hasReceipt && st === 'issued'
  const pdfMissing = issued && !event.paperless_receipt_pdf_path
  const canSend = issued && !!event.paperless_receipt_pdf_path
  const releasable = st === 'issued' || st === 'unknown' || st === 'failed' || stale
  const marker = billNotClosed(event)
  const sentAt = sends?.get(event.id) ?? null
  const btn = 'h-6 gap-1 px-1.5 text-[11px]'

  const download = async () => {
    if (!event.paperless_receipt_pdf_path || !event.receipt_number) return
    setBusy('download'); onError?.(null)
    const err = await downloadStoredReceipt(event.paperless_receipt_pdf_path, event.receipt_number, deal.client_name)
    if (err) onError?.(err)
    setBusy(null)
  }
  const fetchPdf = async () => {
    setBusy('fetch'); onError?.(null)
    const r = await callPaperlessReceipt({ action: 'fetch_pdf', event_id: event.id })
    if (!r.ok) onError?.(r.error)
    await changed()
    setBusy(null)
  }
  const openSend = (n: string | null, acked = false) => { setSendNumber(n ?? event.receipt_number); setSendAcked(acked); setSendOpen(true) }
  // Repair 58 (R2 guard): a console-issued receipt above ₪5,000 before VAT with no מספר הקצאה → warning + confirm in the send dialog.
  const sendAllocMissing = st === 'issued' && allocationMissing(toAgorot(event.amount), event.paperless_receipt_tax_confirm)

  // Opened by the host after a payment date was saved on a row without a חשבון עסקה number (should not happen — the input
  // is disabled there — but the dialog then says why instead of offering anything).
  const blockedReason = !(event.invoice_number ?? '').trim() ? 'יש להפיק חשבון עסקה תחילה' : null
  // Repair 57: in the compact table cell the amber marker is a muted SECOND line, not part of the icon row.
  const hasButtons = showIssue || needsCheck || issued || releasable || (showLabels && marker) || dlgOpen

  return (
    <Fragment>
      {hasButtons && (
        <div className={cn('flex items-center', showLabels ? 'mt-2 flex-wrap gap-1' : 'mt-1 h-6 flex-nowrap gap-0')} data-testid="receipt-actions">
          {needsCheck && (
            <Button type="button" size="sm" variant="outline" onClick={() => setDlgOpen(true)} title="תוצאת הפעולה הקודמת אינה ודאית — בדוק בפייפרלס וקשר את המסמך" aria-label="בדוק בפייפרלס" data-testid="receipt-reconcile-btn"
              className={cn(btn, 'border-amber-400 text-amber-800 hover:bg-amber-50', !showLabels && 'w-6 px-0')}>
              <SearchCheck className="h-3.5 w-3.5" />{showLabels && 'בדוק'}
            </Button>
          )}
          {showIssue && (
            <span title={issueTitle} className="inline-block">
              <Button type="button" size="sm" variant="outline" disabled={!elig.ok} onClick={() => setDlgOpen(true)} aria-label={LINK_RECEIPT_LABEL} data-testid="receipt-issue-btn"
                className={cn(btn, 'border-purple-300 text-purple-700 hover:bg-purple-50', !showLabels && 'w-6 px-0')}>
                <Link2 className="h-3.5 w-3.5" />{showLabels && LINK_RECEIPT_LABEL}
              </Button>
            </span>
          )}
          {canSend && (
            <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void download()}
              title="הורד חשבונית מס/קבלה (PDF)" aria-label="הורד חשבונית מס/קבלה (PDF)" data-testid="receipt-pdf-btn" className={cn(btn, 'text-purple-700 hover:bg-purple-50', !showLabels && 'w-6 px-0')}>
              <FileDown className="h-3.5 w-3.5" />{showLabels && 'PDF'}
            </Button>
          )}
          {pdfMissing && (
            <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void fetchPdf()}
              title="הורד PDF מפייפרלס — הקובץ לא נשמר בקונסול" aria-label="הורד PDF של חשבונית המס/קבלה מפייפרלס" data-testid="receipt-fetch-pdf-btn" className={cn(btn, 'text-amber-800 hover:bg-amber-50', !showLabels && 'w-6 px-0')}>
              <FileDown className={cn('h-3.5 w-3.5', busy === 'fetch' && 'animate-pulse')} />{showLabels && (busy === 'fetch' ? '…' : 'הורד')}
            </Button>
          )}
          {canSend && (
            <Button type="button" size="sm" variant="ghost" onClick={() => openSend(null)}
              title="שלח חשבונית מס/קבלה ללקוח" aria-label="שלח חשבונית מס/קבלה ללקוח" data-testid="receipt-send-btn" className={cn(btn, 'text-purple-700 hover:bg-purple-50', !showLabels && 'w-6 px-0')}>
              <Send className="h-3.5 w-3.5" />{showLabels && 'שלח ללקוח'}
            </Button>
          )}
          {releasable && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setReleaseOpen(true)} title="בטל קישור של חשבונית המס/קבלה — שחרר את השורה לקישור חוזר"
              aria-label="בטל קישור חשבונית מס/קבלה" data-testid="receipt-release-btn" className={cn(btn, 'text-red-700 hover:bg-red-50', !showLabels && 'w-6 px-0')}>
              <Ban className="h-3.5 w-3.5" />{showLabels && 'בטל קישור'}
            </Button>
          )}
          {showLabels && marker && (
            <button type="button" onClick={() => setCloseOpen(true)} data-testid="bill-not-closed-marker"
              title={`נשאר לסגור את חשבון העסקה ${event.invoice_number ?? ''} בפייפרלס`}
              className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1 text-[10px] leading-4 text-amber-800 hover:bg-amber-100 whitespace-nowrap">
              לסגור בפייפרלס
            </button>
          )}
        </div>
      )}
      {!showLabels && marker && (
        <button type="button" onClick={() => setCloseOpen(true)} data-testid="bill-not-closed-marker"
          title={`נשאר לסגור את חשבון העסקה ${event.invoice_number ?? ''} בפייפרלס`}
          className="mt-0.5 block max-w-full truncate text-[10px] leading-tight text-amber-700 hover:underline">
          ● לסגור בפייפרלס
        </button>
      )}
      {allocationRow && issued && (
        <AllocationRowAction kind="receipt" eventId={event.id} documentId={event.paperless_receipt_document_id} missing={sendAllocMissing}
          onRefreshed={changed} testId="row-receipt-allocation" />
      )}
      {sentAt && <div className={cn('mt-0.5 text-[10px] leading-tight text-muted-foreground', !showLabels && 'truncate')} data-testid="receipt-sent-line">נשלח ללקוח ב-{jerusalemDmy(sentAt)}</div>}

      {dlgOpen && (
        <PaperlessReceiptDialog
          open={dlgOpen}
          onOpenChange={setDlgOpen}
          event={{ id: event.id, amount: event.amount, invoice_number: event.invoice_number, payment_date: event.payment_date ?? null, paperless_document_id: event.paperless_document_id ?? null }}
          clientName={deal.client_name}
          cardName={link?.paperless_client_name ?? null}
          taxId={link?.company_id ?? null}
          itemLine={itemLine}
          blockedReason={blockedReason}
          onChanged={changed}
          onSendToClient={(n, acked) => { setDlgOpen(false); openSend(n, !!acked) }}
        />
      )}
      {sendOpen && sendNumber && (
        <SendReceiptEmailDialog
          open={sendOpen}
          onOpenChange={setSendOpen}
          event={{ id: event.id, transaction_id: event.transaction_id, event_index: event.event_index, advance_applied: event.advance_applied, receipt_number: sendNumber }}
          onSent={changed}
          allocationMissing={sendAllocMissing && !sendAcked}
          allocationRefresh={{ kind: 'receipt', eventId: event.id, documentId: event.paperless_receipt_document_id, onRefreshed: changed }}
        />
      )}
      {releaseOpen && (
        <ReleaseReceiptDialog open={releaseOpen} onOpenChange={setReleaseOpen} eventId={event.id} receiptNumber={event.receipt_number} status={st} onReleased={changed} />
      )}
      {closeOpen && (
        <BillClosedDialog open={closeOpen} onOpenChange={setCloseOpen} eventId={event.id} invoiceNumber={event.invoice_number} documentId={event.paperless_document_id ?? null} onChanged={changed} />
      )}
    </Fragment>
  )
}

/** "בטל הפקה" of a receipt — mirrors ReleaseIssueDialog (Repair 46). Nothing is cancelled in Paperless. The payment date stays. */
function ReleaseReceiptDialog({ open, onOpenChange, eventId, receiptNumber, status, onReleased }: {
  open: boolean; onOpenChange: (o: boolean) => void; eventId: string; receiptNumber: string | null; status: string | null; onReleased: () => void | Promise<unknown>
}) {
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const release = async () => {
    setBusy(true); setError(null)
    const r = await callPaperlessReceipt<{ warning: string | null }>({ action: 'release', event_id: eventId, confirmed: true })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setWarning(r.data.warning); setDone(true)
    await onReleased()
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && busy) return; onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-md" data-testid="receipt-release-dialog">
        <DialogHeader>
          <DialogTitle>בטל קישור{receiptNumber ? ` — חשבונית מס/קבלה ${receiptNumber}` : ''}</DialogTitle>
          <DialogDescription>הפעולה מנקה את מספר חשבונית המס/קבלה מהשורה ומשחררת אותה לקישור חוזר. היא לא מבטלת דבר בפייפרלס. תאריך התשלום נשמר.</DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="space-y-2 text-sm">
            <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-emerald-900" data-testid="receipt-release-done">ההפקה בוטלה בקונסול</div>
            {warning && <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900">{warning}</div>}
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            {status === 'unknown' && <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900">ודא בפייפרלס שלא הופק מסמך</div>}
            <label className="flex cursor-pointer items-center gap-2">
              <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(!!v)} data-testid="receipt-release-confirm" />
              <span>ביטלתי / מחקתי את המסמך בפייפרלס</span>
            </label>
            {error && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert">{error}</div>}
          </div>
        )}
        <DialogFooter className="sm:justify-start gap-2">
          {!done && (
            <Button disabled={!confirmed || busy} onClick={() => void release()} className="bg-red-600 hover:bg-red-700 text-white" data-testid="receipt-release-submit">
              {busy ? 'מבטל…' : 'בטל קישור'}
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>סגור</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The amber marker's dialog: link to the bill in Paperless + "סגרתי בפייפרלס". */
function BillClosedDialog({ open, onOpenChange, eventId, invoiceNumber, documentId, onChanged }: {
  open: boolean; onOpenChange: (o: boolean) => void; eventId: string; invoiceNumber: string | null; documentId: string | null; onChanged: () => void | Promise<unknown>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const bill = paperlessBillLink(documentId)
  const mark = async () => {
    setBusy(true); setError(null)
    const err = await setBillClosedManually(eventId, true)
    setBusy(false)
    if (err) { setError(err); return }
    await onChanged()
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && busy) return; onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-md" data-testid="bill-closed-dialog">
        <DialogHeader>
          <DialogTitle>נשאר לסגור את חשבון העסקה {invoiceNumber} בפייפרלס</DialogTitle>
          <DialogDescription>חשבון העסקה עדיין מסומן כפתוח בקונסול. חשבונית מס/קבלה שהופקה כמסמך המשך סוגרת אותו בפייפרלס; מסמך שלא הופק כך (כמו 30125) אינו סוגר אותו.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <a href={bill.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-purple-700 underline" data-testid="bill-closed-link">
            <ExternalLink className="h-3.5 w-3.5" />{bill.deep ? 'פתח בפייפרלס' : `פתח את רשימת המסמכים בפייפרלס וחפש את מספר ${invoiceNumber}`}
          </a>
          {bill.deep && <p className="text-xs text-muted-foreground" data-testid="bill-closed-hint">תפריט הפעולות ← 'סגירת עסקה'</p>}
          {error && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert">{error}</div>}
        </div>
        <DialogFooter className="sm:justify-start gap-2">
          <Button disabled={busy} onClick={() => void mark()} data-testid="bill-closed-mark" className="bg-purple-600 hover:bg-purple-700 text-white">{busy ? 'שומר…' : 'סגרתי בפייפרלס'}</Button>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>סגור</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
