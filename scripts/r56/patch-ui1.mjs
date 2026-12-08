import { patchFile } from './patch.mjs'
patchFile('src/lib/types.ts', [[
`  paperless_issue_error?: string | null
  created_at: string`,
`  paperless_issue_error?: string | null
  /** Repair 56 — the חשבונית מס/קבלה issued from the console. Written ONLY by the claim/release RPCs and the paperless-receipt edge function. */
  paperless_receipt_status?: 'issuing' | 'issued' | 'failed' | 'unknown' | null
  paperless_receipt_started_at?: string | null
  paperless_receipt_document_id?: string | null
  paperless_receipt_pdf_path?: string | null
  paperless_receipt_error?: string | null
  paperless_receipt_date?: string | null
  paperless_receipt_payments?: unknown
  /** Repair 56 — "סגרתי בפייפרלס": Oren closed the חשבון עסקה in Paperless by hand (RPC bhr_set_bill_closed_manually). */
  paperless_bill_closed_manually_at?: string | null
  created_at: string`]])
patchFile('src/lib/auditLabels.ts', [[
`  paperless_issue_error: 'שגיאת הפקה בפייפרלס',`,
`  paperless_issue_error: 'שגיאת הפקה בפייפרלס',
  paperless_receipt_status: 'סטטוס הפקת חשבונית מס/קבלה',
  paperless_receipt_started_at: 'תחילת הפקת חשבונית מס/קבלה',
  paperless_receipt_document_id: 'מזהה חשבונית מס/קבלה בפייפרלס',
  paperless_receipt_pdf_path: 'קובץ PDF של חשבונית המס/קבלה',
  paperless_receipt_error: 'שגיאת הפקת חשבונית מס/קבלה',
  paperless_receipt_date: 'תאריך חשבונית מס/קבלה',
  paperless_receipt_payments: 'פרטי תשלום בחשבונית מס/קבלה',
  paperless_bill_closed_manually_at: 'חשבון עסקה נסגר בפייפרלס',`]])
patchFile('src/pages/BillingReports.tsx', [
[`import PaperlessEventActions from '@/components/PaperlessEventActions'`,
 `import PaperlessEventActions from '@/components/PaperlessEventActions'\nimport PaperlessReceiptActions from '@/components/PaperlessReceiptActions'`],
[`type PaperlessRowCtx = {
  isAdmin: boolean`, `type PaperlessRowCtx = {
  isAdmin: boolean
  /** Repair 56: the viewer's role (admin → receipt actions; administration → passive "ממתין להפקת חשבונית מס/קבלה"). */
  role: string | null`],
[`  const paperlessCtx = (e: EventWithTxn): PaperlessRowCtx => ({
    isAdmin,`, `  const paperlessCtx = (e: EventWithTxn): PaperlessRowCtx => ({
    isAdmin,
    role: profile?.role ?? null,`],
[`  const [rowError, setRowError] = useState<string | null>(null)
  // Repair 36: optimistic`, `  const [rowError, setRowError] = useState<string | null>(null)
  // Repair 56: bumped after a payment date is saved on an invoiced row → opens "הפקת חשבונית מס/קבלה" (admin only).
  const [receiptSignal, setReceiptSignal] = useState(0)
  // Repair 36: optimistic`],
[`  const saveField = async (field: EditableBillingField, value: string) => {
    setBusy(field)`, `  const saveField = async (field: EditableBillingField, value: string): Promise<boolean> => {
    setBusy(field)`],
[`      if (error) throw error
      onChanged()
    } catch (err) {
      console.error('BillingEventDashRow save error:', err)
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setRowError(isTimeout ? 'פג זמן — נסה שנית' : 'שגיאה בשמירה')
    } finally {`, `      if (error) throw error
      onChanged()
      return true
    } catch (err) {
      console.error('BillingEventDashRow save error:', err)
      const isTimeout = err instanceof DOMException && err.name === 'AbortError'
      setRowError(isTimeout ? 'פג זמן — נסה שנית' : 'שגיאה בשמירה')
      return false
    } finally {`],
[`          onBlur={() => receipt !== (event.receipt_number ?? '') && void saveField('receipt_number', receipt)}
          className="h-7 w-[4.5rem] px-1.5 text-xs"
          disabled={!transactionApproved}
          title={awaitingApprovalTitle}
          placeholder={busy === 'receipt_number' ? 'שומר...' : ''}
        />
      </TableCell>`, `          onBlur={() => receipt !== (event.receipt_number ?? '') && void saveField('receipt_number', receipt)}
          className="h-7 w-[4.5rem] px-1.5 text-xs"
          disabled={!transactionApproved || receiptLocked}
          title={awaitingApprovalTitle ?? (receiptLocked ? RECEIPT_LOCKED_TITLE : undefined)}
          placeholder={busy === 'receipt_number' ? 'שומר...' : ''}
        />
        <PaperlessReceiptActions
          role={paperless.role}
          event={event}
          deal={event.transactions}
          link={paperless.link}
          siblings={paperless.siblings}
          serviceName={paperless.serviceName}
          onChanged={onChanged}
          onError={setRowError}
          openIssueSignal={receiptSignal}
        />
      </TableCell>`],
[`          onBlur={() => paymentDate !== (event.payment_date ?? '') && void saveField('payment_date', paymentDate)}
          className="h-7 w-[7rem] min-w-0 px-1 text-xs"
          disabled={!transactionApproved || !event.receipt_number}
          title={awaitingApprovalTitle ?? (!event.receipt_number ? 'יש להזין מספר חשבונית מס קבלה תחילה' : undefined)}`,
 `          onBlur={() => {
            if (paymentDate === (event.payment_date ?? '')) return
            const opensReceipt = !!paymentDate && opensReceiptDialog(paperless.role, event)
            void saveField('payment_date', paymentDate).then((ok) => { if (ok && opensReceipt) setReceiptSignal((n) => n + 1) })
          }}
          className="h-7 w-[7rem] min-w-0 px-1 text-xs"
          disabled={!transactionApproved || !paymentDateEditable(event)}
          title={awaitingApprovalTitle ?? paymentDateTitle(event)}`],
[`  const hasInvoiceNumber = !!event.invoice_number
  // The dot:`, `  const hasInvoiceNumber = !!event.invoice_number
  const receiptLocked = isReceiptLocked(event)
  // The dot:`],
[`function BillingEventDashRow({`, `// Repair 56 — the payment date of an invoiced row can be entered before the receipt (the money arrived → issue the
// חשבונית מס/קבלה). Rows without a חשבון עסקה keep the old rule (only with a receipt number).
const RECEIPT_LOCKED_TITLE = 'חשבונית המס/קבלה הופקה מפייפרלס — לשינוי השתמש ב"בטל הפקה"'
const isReceiptLocked = (e: { paperless_receipt_status?: string | null }) =>
  e.paperless_receipt_status === 'issued' || e.paperless_receipt_status === 'issuing' || e.paperless_receipt_status === 'unknown'
const paymentDateEditable = (e: { invoice_number: string | null; receipt_number: string | null; paperless_receipt_status?: string | null }) =>
  (!!e.receipt_number || !!e.invoice_number) && !isReceiptLocked(e)
const paymentDateTitle = (e: { invoice_number: string | null; receipt_number: string | null; paperless_receipt_status?: string | null }) =>
  isReceiptLocked(e) ? RECEIPT_LOCKED_TITLE : !e.receipt_number && !e.invoice_number ? 'יש להפיק חשבון עסקה תחילה' : undefined
/** Saving a payment date opens "הפקת חשבונית מס/קבלה" for admin on an invoiced row with no receipt. */
const opensReceiptDialog = (role: string | null, e: { status: string; invoice_number: string | null; receipt_number: string | null }) =>
  role === 'admin' && e.status !== 'cancelled' && !!e.invoice_number && !e.receipt_number

function BillingEventDashRow({`],
])
