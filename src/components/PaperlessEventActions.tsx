// Repair 45/46 — THE Paperless actions of one billing event, used by BOTH דוחות חיוב (a table row) and the deal dialog
// (BillingEventRow). One implementation: eligibility (billEligibility), "הפק" / "בדוק" / PDF download / "שלח ללקוח" /
// "בטל הפקה", and the three dialogs they open. Admin only — renders nothing for anyone else (the server enforces it too).
import { Fragment, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { FileDown, FilePlus, Ban, Send, SearchCheck, BellRing } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { allocationMissing, billEligibility, chargeTypeOf, dealItemLine, isStaleIssuing } from '@/lib/paperlessBill'
import { callPaperlessInvoice, downloadStoredInvoice } from '@/lib/paperlessInvoice'
import { toAgorot } from '@/lib/finance'
import PaperlessIssueDialog from '@/components/PaperlessIssueDialog'
import { warrantyConfirmLine, type SplitSendPlan } from '@/lib/sendDate'
import { todayIsrael } from '@/lib/attendance'
import { AllocationRowAction } from '@/components/AllocationNumber'
import ReleaseIssueDialog from '@/components/ReleaseIssueDialog'
import SendBillingEmailDialog from '@/components/SendBillingEmailDialog'
import SendReminderDialog from '@/components/SendReminderDialog'
import { isReminderEligible } from '@/lib/reminderEmail'
import { lastReminderText, type ReminderStat } from '@/lib/emailLog'
import { cn } from '@/lib/utils'

export type PaperlessActionEvent = {
  id: string
  transaction_id: string
  event_index: number
  amount: number | string
  description: string | null
  advance_applied: number | string | null
  status: string
  invoice_number: string | null
  receipt_number: string | null
  paperless_issue_status?: 'issuing' | 'issued' | 'failed' | 'unknown' | null
  paperless_issue_started_at?: string | null
  paperless_pdf_path?: string | null
  paperless_issue_error?: string | null
  /** Repair 58 — מספר הקצאה of the חשבון עסקה */
  paperless_tax_confirm?: string | null
  /** Repair 60 — Paperless sDocumentID of the bill ("פתח בפייפרלס") */
  paperless_document_id?: string | null
  // Repair 50 (reminder eligibility — only read when the host passes `reminder`)
  invoice_date?: string | null
  due_date?: string | null
  payment_date?: string | null
}
export type PaperlessActionDeal = {
  client_name: string
  service_type?: string | null
  needs_approval?: boolean | null
  approved_at?: string | null
  custom_fields?: Record<string, unknown> | null
}
/** Repair 50 — entry point 2 (דוחות חיוב row): the client the reminder dialog opens for + the last-reminder stat of THIS event. */
export type ReminderCtx = { clientId: string | null; today: string; stat?: ReminderStat }
export type PaperlessLink = { paperless_client_id: string | null; paperless_client_name: string | null; company_id: string | null } | null

export default function PaperlessEventActions({
  isAdmin, event, deal, link, siblings, serviceName, onChanged, onError, showLabels = false, reminder, allocationRow = false, extra,
  sendPlan = null,
}: {
  isAdmin: boolean
  event: PaperlessActionEvent
  deal: PaperlessActionDeal
  link: PaperlessLink
  siblings: { amount: number | string; status: string; advance_applied?: number | string | null }[]
  serviceName: string | null
  onChanged: () => void | Promise<unknown>
  /** Shows an inline error in the host (row error line). */
  onError?: (msg: string | null) => void
  /** true in the deal dialog (room for text labels); false in the narrow table cell (icons + short text). */
  showLabels?: boolean
  /** Repair 50: when given, an eligible billed row also gets "שלח תזכורת" (admin only; דוחות חיוב passes it). */
  reminder?: ReminderCtx
  /** Repair 60: דוחות חיוב passes true → "רענן מספר הקצאה" + "פתח בפייפרלס" while a console-issued bill has no value. */
  allocationRow?: boolean
  /** Repair 57: extra compact buttons rendered at the END of the same icon row (דוחות חיוב passes "הורד דוח"). */
  extra?: ReactNode
  /** Repair 83: the event's recommended-send plan — a guarantee-tied event shows the guarantee end in the issue confirm. */
  sendPlan?: SplitSendPlan | null
}) {
  const qc = useQueryClient()
  const [pdOpen, setPdOpen] = useState(false)
  const [pdMode, setPdMode] = useState<'issue' | 'reconcile'>('issue')
  const [busy, setBusy] = useState<string | null>(null)
  const [releaseOpen, setReleaseOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  const [sendNumber, setSendNumber] = useState<string | null>(null)
  const [sendAcked, setSendAcked] = useState(false) // Repair 58: already confirmed in the issue dialog's success step
  const [remindOpen, setRemindOpen] = useState(false)

  if (!isAdmin) return null

  // One refresh path: the host's own refetch + every list that shows a billing event (BillingReports, the deal dialog).
  const changed = async () => {
    await onChanged()
    await Promise.all(['billing_events_dashboard', 'billing_reports_deals', 'billing_events'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
  }

  const hasInvoiceNumber = !!event.invoice_number
  const nonCancelledSiblings = siblings.filter((s) => s.status !== 'cancelled')
  const chargeType = chargeTypeOf({ amount: event.amount, advance_applied: event.advance_applied }, nonCancelledSiblings)
  const elig = billEligibility({
    isAdmin, event, deal, serviceName, clientPaperlessId: link?.paperless_client_id ?? null, chargeType,
  })
  const issueStatus = event.paperless_issue_status ?? null
  const cf = deal.custom_fields ?? {}
  const itemLineText = dealItemLine(cf, chargeType) // Repair 74: an advance needs no candidate
  const stale = isStaleIssuing(issueStatus, event.paperless_issue_started_at)
  const needsCheck = !hasInvoiceNumber && (issueStatus === 'unknown' || stale)
  const pdfMissing = hasInvoiceNumber && issueStatus === 'issued' && !event.paperless_pdf_path
  const showIssue = !hasInvoiceNumber && event.status !== 'cancelled'
  const issueTitle = elig.ok
    ? 'הפק חשבון עסקה בפייפרלס'
    : needsCheck
      ? 'תוצאת ההפקה אינה ודאית — בדוק בפייפרלס'
      : elig.reason + (issueStatus === 'failed' && event.paperless_issue_error ? ' · ניסיון אחרון: ' + event.paperless_issue_error : '')

  // "בטל הפקה": a row with an issue on record (issued / unknown / failed, or a stale claim). Paid rows: shown, disabled.
  const releasable = issueStatus === 'issued' || issueStatus === 'unknown' || issueStatus === 'failed' || stale
  const paid = event.status === 'paid' || !!(event.receipt_number ?? '').trim()
  const canSend = hasInvoiceNumber && !!event.paperless_pdf_path
  const canRemind = !!reminder?.clientId && isReminderEligible({ status: event.status, invoice_number: event.invoice_number, invoice_date: event.invoice_date ?? null, due_date: event.due_date ?? null, payment_date: event.payment_date ?? null, receipt_number: event.receipt_number }, reminder.today)
  const remindedText = reminder?.stat && reminder.stat.count > 0 ? lastReminderText(reminder.stat) : null

  const btn = 'h-6 gap-1 px-1.5 text-[11px]'
  const downloadPdf = async () => {
    if (!event.paperless_pdf_path || !event.invoice_number) return
    setBusy('download'); onError?.(null)
    const err = await downloadStoredInvoice(event.paperless_pdf_path, event.invoice_number, deal.client_name)
    if (err) onError?.(err)
    setBusy(null)
  }
  const fetchPdf = async () => {
    setBusy('fetch'); onError?.(null)
    const r = await callPaperlessInvoice({ action: 'fetch_pdf', event_id: event.id })
    if (!r.ok) onError?.(r.error)
    await changed()
    setBusy(null)
  }
  const openSend = (n: string | null, acked = false) => { setSendNumber(n ?? event.invoice_number); setSendAcked(acked); setSendOpen(true) }
  // Repair 58 (R2 guard): a bill issued from the console above ₪5,000 before VAT with no מספר הקצאה → the send dialog
  // shows the warning and needs the explicit confirm (unless it was already given in the success step).
  const sendAllocMissing = issueStatus === 'issued' && allocationMissing(toAgorot(event.amount), event.paperless_tax_confirm)

  return (
    <Fragment>
      <div className={cn('flex items-center', showLabels ? 'mt-2 flex-wrap gap-1' : 'h-6 flex-nowrap gap-0')} data-testid="paperless-actions">
        {showIssue && (needsCheck ? (
          <Button type="button" size="sm" variant="outline" onClick={() => { setPdMode('reconcile'); setPdOpen(true) }} title={issueTitle} aria-label="בדוק בפייפרלס" data-testid="paperless-reconcile-btn"
            className={cn(btn, 'border-amber-400 text-amber-800 hover:bg-amber-50', !showLabels && 'w-6 px-0')}>
            <SearchCheck className="h-3.5 w-3.5" />{showLabels && 'בדוק'}
          </Button>
        ) : (
          <span title={issueTitle} className="inline-block">
            <Button type="button" size="sm" variant="outline" disabled={!elig.ok} onClick={() => { setPdMode('issue'); setPdOpen(true) }} data-testid="paperless-issue-btn" aria-label="הפק חשבון עסקה"
              className={cn(btn, 'border-purple-300 text-purple-700 hover:bg-purple-50', !showLabels && 'w-6 px-0')}>
              <FilePlus className="h-3.5 w-3.5" />{showLabels && 'הפק'}
            </Button>
          </span>
        ))}
        {hasInvoiceNumber && event.paperless_pdf_path && (
          <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void downloadPdf()}
            title="הורד חשבון עסקה (PDF)" aria-label="הורד חשבון עסקה (PDF)" data-testid="paperless-pdf-btn" className={cn(btn, 'text-purple-700 hover:bg-purple-50', !showLabels && 'w-6 px-0')}>
            <FileDown className="h-3.5 w-3.5" />{showLabels && 'PDF'}
          </Button>
        )}
        {pdfMissing && (
          <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void fetchPdf()}
            title="הורד PDF מפייפרלס — הקובץ לא נשמר בקונסול" aria-label="הורד PDF מפייפרלס" data-testid="paperless-fetch-pdf-btn" className={cn(btn, 'text-amber-800 hover:bg-amber-50', !showLabels && 'w-6 px-0')}>
            <FileDown className={cn('h-3.5 w-3.5', busy === 'fetch' && 'animate-pulse')} />{showLabels && (busy === 'fetch' ? '…' : 'הורד')}
          </Button>
        )}
        {canSend && (
          <Button type="button" size="sm" variant="ghost" onClick={() => openSend(null)}
            title="שלח ללקוח" aria-label="שלח ללקוח" data-testid="paperless-send-btn" className={cn(btn, 'text-purple-700 hover:bg-purple-50', !showLabels && 'w-6 px-0')}>
            <Send className="h-3.5 w-3.5" />{showLabels && 'שלח ללקוח'}
          </Button>
        )}
        {canRemind && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setRemindOpen(true)}
            title="שלח תזכורת תשלום ללקוח" aria-label="שלח תזכורת" data-testid="paperless-remind-btn" className={cn(btn, 'text-purple-700 hover:bg-purple-50', !showLabels && 'w-6 px-0')}>
            <BellRing className="h-3.5 w-3.5" />{showLabels && 'שלח תזכורת'}
          </Button>
        )}
        {releasable && (
          <span title={paid ? 'לא ניתן לבטל הפקה של חיוב ששולם' : 'בטל הפקה — שחרר את השורה להפקה חוזרת'} className="inline-block">
            <Button type="button" size="sm" variant="ghost" disabled={paid} onClick={() => setReleaseOpen(true)}
              aria-label="בטל הפקה" data-testid="paperless-release-btn" className={cn(btn, 'text-red-700 hover:bg-red-50', !showLabels && 'w-6 px-0')}>
              <Ban className="h-3.5 w-3.5" />{showLabels && 'בטל הפקה'}
            </Button>
          </span>
        )}
        {extra}
      </div>
      {allocationRow && hasInvoiceNumber && issueStatus === 'issued' && (
        <AllocationRowAction kind="bill" eventId={event.id} documentId={event.paperless_document_id} missing={sendAllocMissing}
          onRefreshed={changed} testId="row-bill-allocation" />
      )}
      {remindedText && <div className={cn('mt-0.5 text-[10px] leading-tight text-muted-foreground', !showLabels && 'truncate')} title={remindedText} data-testid="row-last-reminder">{remindedText}</div>}

      {remindOpen && reminder?.clientId && (
        <SendReminderDialog open onOpenChange={setRemindOpen} clientId={reminder.clientId} preselectEventId={event.id} onSent={changed} />
      )}
      {pdOpen && (
        <PaperlessIssueDialog
          open={pdOpen}
          onOpenChange={setPdOpen}
          mode={pdMode}
          event={event}
          clientName={deal.client_name}
          cardName={link?.paperless_client_name ?? null}
          taxId={link?.company_id ?? null}
          itemLine={itemLineText}
          amountAgorot={toAgorot(event.amount)}
          warrantyLine={sendPlan?.basis === 'guarantee' && sendPlan.warrantyEnd ? warrantyConfirmLine(sendPlan.warrantyEnd, todayIsrael()) : null}
          onChanged={changed}
          onSendToClient={(n, acked) => { setPdOpen(false); openSend(n, !!acked) }}
        />
      )}
      {releaseOpen && (
        <ReleaseIssueDialog
          open={releaseOpen}
          onOpenChange={setReleaseOpen}
          eventId={event.id}
          invoiceNumber={event.invoice_number}
          issueStatus={issueStatus}
          onReleased={changed}
        />
      )}
      {sendOpen && sendNumber && (
        <SendBillingEmailDialog
          open={sendOpen}
          onOpenChange={setSendOpen}
          event={{ id: event.id, transaction_id: event.transaction_id, event_index: event.event_index, amount: event.amount, description: event.description, advance_applied: event.advance_applied, invoice_number: sendNumber }}
          onSent={changed}
          allocationMissing={sendAllocMissing && !sendAcked}
          allocationRefresh={{ kind: 'bill', eventId: event.id, documentId: event.paperless_document_id, onRefreshed: changed }}
        />
      )}
    </Fragment>
  )
}
