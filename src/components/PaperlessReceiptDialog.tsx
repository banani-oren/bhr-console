// Repair 56 — "הפקת חשבונית מס/קבלה" (admin only). Two modes:
//  • issue     — summary (card + ח.פ, item line, before VAT, VAT, total) + payment-lines editor → Paperless PREVIEW requested
//                once on open (image + "מספר צפוי: N", never shown as the real number) → "הפק חשבונית מס/קבלה" → success
//                (download / שלח ללקוח / close-the-bill notice + "סגרתי בפייפרלס").
//  • reconcile — for an 'unknown' receipt: "בדוק בפייפרלס" (ONE search) → "זה המסמך" / "לא הופק מסמך — אפשר הפקה חוזרת".
// An event with no חשבון עסקה number shows only "יש להפיק חשבון עסקה תחילה". Closing never issues anything.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { fromAgorot, toAgorot } from '@/lib/finance'
import { MSG_ALLOCATION_AFTER_ISSUE, allocationMissing, vatAgorot } from '@/lib/paperlessBill'
import { AllocationAck, AllocationLine } from '@/components/AllocationNumber'
import {
  APP_TYPES, CREDIT_TYPES, PAYMENT_METHODS, defaultPaymentLines, normalizePaymentLines, paperlessBillLink,
  totalWithVatAgorot, validatePaymentLines, type PaymentLines, type PaymentMethod,
} from '@/lib/paperlessReceipt'
import {
  callPaperlessReceipt, downloadStoredReceipt, setBillClosedManually,
  type ReceiptIssueData, type ReceiptMatch, type ReceiptPreviewData,
} from '@/lib/paperlessReceiptClient'
import { cn } from '@/lib/utils'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' })
const money = (agorot: number) => ILS.format(fromAgorot(agorot))
const dmy = (iso: string | null | undefined) => {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'
}
const shekelText = (agorot: number | null) => (agorot == null ? '' : (agorot / 100).toFixed(2))
/** "1,234.50" / "1234.5" → agorot; null when not a number. */
const parseShekel = (s: string): number | null => {
  const t = s.replace(/[₪,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  return toAgorot(t)
}

export type ReceiptDialogEvent = {
  id: string
  amount: number | string
  invoice_number: string | null
  payment_date?: string | null
  paperless_document_id?: string | null
}

type Phase =
  | 'blocked' | 'previewing' | 'ready' | 'preview_error' | 'issuing' | 'done' | 'issue_error' | 'unknown'
  | 'rec_idle' | 'rec_searching' | 'rec_results' | 'rec_error'

const SELECT = 'h-8 rounded-md border border-input bg-background px-2 text-sm'

export default function PaperlessReceiptDialog({
  open, onOpenChange, mode, event, clientName, cardName, taxId, itemLine, blockedReason, onChanged, onSendToClient,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  mode: 'issue' | 'reconcile'
  event: ReceiptDialogEvent
  clientName: string
  cardName: string | null
  taxId: string | null
  itemLine: string
  /** When set (e.g. "יש להפיק חשבון עסקה תחילה"), the dialog explains it and offers nothing else. */
  blockedReason?: string | null
  onChanged: () => void | Promise<unknown>
  /** Repair 58: allocationAcked = the admin already ticked "בדקתי בפייפרלס" in the success step. */
  onSendToClient?: (receiptNumber: string, allocationAcked?: boolean) => void
}) {
  const amountAgorot = toAgorot(event.amount)
  const totalAgorot = totalWithVatAgorot(amountAgorot)
  const [phase, setPhase] = useState<Phase>('previewing')
  const [preview, setPreview] = useState<ReceiptPreviewData | null>(null)
  const [previewedLines, setPreviewedLines] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [done, setDone] = useState<ReceiptIssueData | null>(null)
  const [matches, setMatches] = useState<ReceiptMatch[]>([])
  const [recWarning, setRecWarning] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [allocAck, setAllocAck] = useState(false) // Repair 58 — R2 guard confirm
  const [closedChecked, setClosedChecked] = useState(false)
  const startedFor = useRef<string | null>(null)

  // ── payment lines (form state, shekel strings) ──
  const [method, setMethod] = useState<PaymentMethod>(2)
  const [mainAmount, setMainAmount] = useState(shekelText(totalAgorot))
  const [withholdingOn, setWithholdingOn] = useState(false)
  const [withholding, setWithholding] = useState('')
  const [checkNumber, setCheckNumber] = useState('')
  const [bank, setBank] = useState('')
  const [branch, setBranch] = useState('')
  const [account, setAccount] = useState('')
  const [creditType, setCreditType] = useState<number | ''>('')
  const [cardSuffix, setCardSuffix] = useState('')
  const [appType, setAppType] = useState<number | ''>('')

  const lines: PaymentLines | null = useMemo(() => {
    const main = parseShekel(mainAmount)
    if (main == null) return null
    const w = withholdingOn ? parseShekel(withholding) : null
    if (withholdingOn && w == null) return null
    return normalizePaymentLines({
      main: {
        method, amount_agorot: main, check_number: checkNumber, bank, branch, account,
        credit_type: creditType === '' ? undefined : creditType, card_suffix: cardSuffix, app_type: appType === '' ? undefined : appType,
      },
      withholding_agorot: withholdingOn ? w : null,
    })
  }, [method, mainAmount, withholdingOn, withholding, checkNumber, bank, branch, account, creditType, cardSuffix, appType])
  const linesError = lines ? validatePaymentLines(lines, amountAgorot) : 'יש להזין סכום תקין (₪, עד שתי ספרות אחרי הנקודה)'
  const linesKey = lines ? JSON.stringify(lines) : null
  const linesChangedSincePreview = !!preview && !!previewedLines && linesKey !== previewedLines

  const resetForm = () => {
    const d = defaultPaymentLines(amountAgorot)
    setMethod(d.main.method); setMainAmount(shekelText(d.main.amount_agorot)); setWithholdingOn(false); setWithholding('')
    setCheckNumber(''); setBank(''); setBranch(''); setAccount(''); setCreditType(''); setCardSuffix(''); setAppType('')
  }

  const runPreview = async (l: PaymentLines) => {
    setPhase('previewing'); setMessage(null)
    const r = await callPaperlessReceipt<ReceiptPreviewData>({ action: 'preview', event_id: event.id, payments: l })
    if (r.ok) { setPreview(r.data); setPreviewedLines(JSON.stringify(l)); setPhase('ready') } else { setMessage(r.error); setPhase('preview_error') }
  }

  // The preview is requested ONCE when the dialog opens, with the default lines (one Paperless call).
  useEffect(() => {
    if (!open) { startedFor.current = null; return }
    const key = `${mode}:${event.id}`
    if (startedFor.current === key) return
    startedFor.current = key
    setPreview(null); setPreviewedLines(null); setMessage(null); setDone(null); setMatches([]); setRecWarning(null); setActionMsg(null); setClosedChecked(false); setAllocAck(false)
    resetForm()
    if (blockedReason) { setPhase('blocked'); return }
    if (mode === 'issue') void runPreview(defaultPaymentLines(amountAgorot))
    else setPhase('rec_idle')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, event.id, blockedReason])

  const onWithholdingChange = (v: string) => {
    setWithholding(v)
    const w = parseShekel(v)
    if (w != null && w < totalAgorot) setMainAmount(shekelText(totalAgorot - w))
  }
  const toggleWithholding = (on: boolean) => {
    setWithholdingOn(on)
    if (!on) { setWithholding(''); setMainAmount(shekelText(totalAgorot)) }
  }

  const issue = async () => {
    if (!lines || linesError) return
    setPhase('issuing'); setMessage(null)
    const r = await callPaperlessReceipt<ReceiptIssueData>({ action: 'issue', event_id: event.id, payments: lines })
    if (r.ok) { setDone(r.data); setPhase('done'); await onChanged(); return }
    if (r.code === 'unknown' || r.code === 'network' || r.code === 'record_failed') { setMessage(r.error); setPhase('unknown'); await onChanged(); return }
    setMessage(r.error); setPhase('issue_error'); await onChanged()
  }

  const search = async () => {
    setPhase('rec_searching'); setMessage(null)
    const r = await callPaperlessReceipt<{ matches: ReceiptMatch[]; warning: string | null }>({ action: 'reconcile', event_id: event.id })
    if (r.ok) { setMatches(r.data.matches); setRecWarning(r.data.warning); setPhase('rec_results') } else { setMessage(r.error); setPhase('rec_error') }
  }
  const confirmMatch = async (m: ReceiptMatch) => {
    setBusyAction('confirm:' + m.number); setMessage(null)
    const r = await callPaperlessReceipt<ReceiptIssueData>({
      action: 'reconcile', event_id: event.id, resolution: 'confirm',
      number: m.number, document_id: m.document_id, amount_agorot: m.amount_agorot, doc_date: m.date, url: m.url, tax_confirm: m.tax_confirm ?? null,
    })
    setBusyAction(null)
    if (r.ok) { setDone(r.data); setPhase('done'); await onChanged() } else setMessage(r.error)
  }
  const markFailed = async () => {
    setBusyAction('failed'); setMessage(null)
    const r = await callPaperlessReceipt({ action: 'reconcile', event_id: event.id, resolution: 'failed' })
    setBusyAction(null)
    if (r.ok) { await onChanged(); onOpenChange(false) } else setMessage(r.error)
  }

  const download = async () => {
    if (!done?.pdf_path) return
    setBusyAction('download'); setActionMsg(null)
    const err = await downloadStoredReceipt(done.pdf_path, done.receipt_number, clientName)
    setBusyAction(null)
    if (err) setActionMsg(err)
  }
  const fetchPdf = async () => {
    setBusyAction('fetch'); setActionMsg(null)
    const r = await callPaperlessReceipt<{ pdf_path: string }>({ action: 'fetch_pdf', event_id: event.id })
    setBusyAction(null)
    if (r.ok && done) { setDone({ ...done, pdf_path: r.data.pdf_path, pdf_message: null }); await onChanged() } else if (!r.ok) setActionMsg(r.error)
  }
  const toggleClosed = async (v: boolean) => {
    setBusyAction('closed'); setActionMsg(null)
    const err = await setBillClosedManually(event.id, v)
    setBusyAction(null)
    if (err) { setActionMsg(err); return }
    setClosedChecked(v)
    await onChanged()
  }

  const vat = vatAgorot(amountAgorot)
  const allocMissing = !!done && allocationMissing(amountAgorot, done.tax_confirm)
  const closeLocked = phase === 'issuing' || phase === 'rec_searching'
  const showForm = mode === 'issue' && ['previewing', 'ready', 'preview_error', 'issuing', 'issue_error'].includes(phase)
  const bill = paperlessBillLink(done?.bill_document_id ?? event.paperless_document_id ?? null)

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && closeLocked) return; onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-2xl sm:max-w-2xl max-h-[92vh] overflow-y-auto" data-testid="receipt-dialog">
        <DialogHeader>
          <DialogTitle>{mode === 'issue' ? 'הפקת חשבונית מס/קבלה' : 'בדיקת הפקת חשבונית מס/קבלה בפייפרלס'}</DialogTitle>
          <DialogDescription>
            {mode === 'issue' ? 'המסמך יופק בפייפרלס ולא יישלח ללקוח' : 'תוצאת ההפקה האחרונה אינה ודאית — בדוק מול פייפרלס לפני כל הפקה חוזרת'}
          </DialogDescription>
        </DialogHeader>

        {phase === 'blocked' && (
          <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert" data-testid="receipt-blocked">{blockedReason}</div>
        )}

        {phase !== 'blocked' && (
          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1.5" data-testid="receipt-summary">
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">כרטיס בפייפרלס</span>
              <span className="font-medium text-left" data-testid="receipt-card">{cardName ?? clientName}{taxId ? ` · ח.פ ${taxId}` : ''}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">שורת הפריט</span>
              <span className="font-medium text-left" data-testid="receipt-item-line">{itemLine}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">חשבון עסקה</span><span>{event.invoice_number ?? '—'}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">תאריך תשלום</span><span data-testid="receipt-payment-date">{dmy(event.payment_date)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">סכום לפני מע&quot;מ</span><span className="font-medium">{money(amountAgorot)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">מע&quot;מ 18%</span><span>{money(vat)}</span></div>
            <div className="flex justify-between gap-3 border-t pt-1.5"><span className="font-medium">סה&quot;כ כולל מע&quot;מ</span><span className="font-semibold" data-testid="receipt-total">{money(totalAgorot)}</span></div>
            {mode === 'issue' && allocationMissing(amountAgorot, null) && (
              <p className="text-xs text-muted-foreground pt-1" data-testid="receipt-allocation-hint">{MSG_ALLOCATION_AFTER_ISSUE}</p>
            )}
          </div>
        )}

        {/* Payment lines */}
        {showForm && (
          <div className="space-y-2 rounded-lg border p-3 text-sm" data-testid="receipt-payments">
            <div className="text-xs font-semibold text-muted-foreground">פרטי התשלום שהתקבל (כולל מע&quot;מ)</div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1"><span className="block text-xs text-muted-foreground">אמצעי תשלום</span>
                <select className={SELECT} value={method} disabled={phase === 'issuing'} onChange={(e) => setMethod(Number(e.target.value) as PaymentMethod)} data-testid="receipt-method">
                  {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              <label className="space-y-1"><span className="block text-xs text-muted-foreground">סכום (₪)</span>
                <Input dir="ltr" className="h-8 w-32 text-sm" value={mainAmount} disabled={phase === 'issuing'} onChange={(e) => setMainAmount(e.target.value)} data-testid="receipt-main-amount" />
              </label>
            </div>
            {method === 1 && (
              <div className="flex flex-wrap gap-2" data-testid="receipt-check-fields">
                <Input dir="ltr" className="h-8 w-28 text-sm" placeholder="מספר צ'ק" value={checkNumber} onChange={(e) => setCheckNumber(e.target.value)} data-testid="receipt-check-number" />
                <Input dir="ltr" className="h-8 w-20 text-sm" placeholder="בנק" value={bank} onChange={(e) => setBank(e.target.value)} data-testid="receipt-bank" />
                <Input dir="ltr" className="h-8 w-20 text-sm" placeholder="סניף" value={branch} onChange={(e) => setBranch(e.target.value)} data-testid="receipt-branch" />
                <Input dir="ltr" className="h-8 w-32 text-sm" placeholder="חשבון" value={account} onChange={(e) => setAccount(e.target.value)} data-testid="receipt-account" />
              </div>
            )}
            {method === 3 && (
              <div className="flex flex-wrap gap-2" data-testid="receipt-credit-fields">
                <select className={SELECT} value={creditType} onChange={(e) => setCreditType(e.target.value === '' ? '' : Number(e.target.value))} data-testid="receipt-credit-type">
                  <option value="">סוג כרטיס</option>
                  {CREDIT_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
                <Input dir="ltr" className="h-8 w-24 text-sm" placeholder="4 ספרות" maxLength={4} value={cardSuffix} onChange={(e) => setCardSuffix(e.target.value)} data-testid="receipt-card-suffix" />
              </div>
            )}
            {method === 5 && (
              <select className={SELECT} value={appType} onChange={(e) => setAppType(e.target.value === '' ? '' : Number(e.target.value))} data-testid="receipt-app-type">
                <option value="">סוג אפליקציה</option>
                {APP_TYPES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <label className="flex cursor-pointer items-center gap-2">
                <Checkbox checked={withholdingOn} disabled={phase === 'issuing'} onCheckedChange={(v) => toggleWithholding(!!v)} data-testid="receipt-withholding-check" />
                <span>ניכוי במקור</span>
              </label>
              {withholdingOn && (
                <Input dir="ltr" className="h-8 w-32 text-sm" placeholder="סכום (₪)" value={withholding} disabled={phase === 'issuing'} onChange={(e) => onWithholdingChange(e.target.value)} data-testid="receipt-withholding-amount" />
              )}
            </div>
            <p className="text-xs text-muted-foreground">תאריך התשלום במסמך: {dmy(event.payment_date)} · סה&quot;כ שורות התשלום חייב להיות {money(totalAgorot)}</p>
            {linesError && <p className="text-xs text-red-700" role="alert" data-testid="receipt-lines-error">{linesError}</p>}
          </div>
        )}

        {/* Preview */}
        {showForm && (
          <div className="space-y-2" data-testid="receipt-preview-area">
            {phase === 'previewing' && <p className="text-sm text-muted-foreground" data-testid="receipt-previewing">טוען תצוגה מקדימה מפייפרלס…</p>}
            {preview && phase !== 'previewing' && phase !== 'preview_error' && (
              <>
                <div className="max-h-[38vh] overflow-y-auto rounded border bg-white" data-testid="receipt-preview-frame">
                  <img src={preview.preview_url} alt="תצוגה מקדימה של חשבונית המס/קבלה" className="w-full" data-testid="receipt-preview-img" />
                </div>
                <p className="text-xs text-muted-foreground" data-testid="receipt-expected-number">
                  מספר צפוי: {preview.expected_number ?? '—'} <span>(תצוגה בלבד — המספר הסופי יינתן בעת ההפקה)</span>
                </p>
              </>
            )}
            {linesChangedSincePreview && phase !== 'issuing' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900" data-testid="receipt-preview-stale">
                <span>פרטי התשלום שונו אחרי התצוגה המקדימה — המסמך יופק עם הפרטים שבטופס.</span>
                <Button size="sm" variant="outline" disabled={!!linesError} onClick={() => lines && void runPreview(lines)} data-testid="receipt-refresh-preview">רענן תצוגה מקדימה</Button>
              </div>
            )}
            {(phase === 'preview_error' || phase === 'issue_error') && message && (
              <div className="rounded border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert" data-testid="receipt-error">{message}</div>
            )}
          </div>
        )}

        {phase === 'unknown' && (
          <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-1" role="alert" data-testid="receipt-unknown">
            <p className="font-medium">{message}</p>
            <p>הפעולה נחסמה עד לבדיקה. סגור חלון זה ולחץ "בדוק" בשורה.</p>
          </div>
        )}

        {/* RECONCILE */}
        {mode === 'reconcile' && phase !== 'done' && phase !== 'blocked' && (
          <div className="space-y-2" data-testid="receipt-reconcile-area">
            {(phase === 'rec_idle' || phase === 'rec_error') && (
              <p className="text-sm">הבדיקה פונה לפייפרלס פעם אחת ומחפשת חשבוניות מס/קבלה של הלקוח מאתמול עד מחר, בסכום זהה לסכום החיוב.</p>
            )}
            {phase === 'rec_searching' && <p className="text-sm text-muted-foreground" data-testid="receipt-searching">בודק בפייפרלס…</p>}
            {phase === 'rec_error' && message && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert" data-testid="receipt-error">{message}</div>}
            {phase === 'rec_results' && (
              <>
                {matches.length === 0 && <p className="text-sm" data-testid="receipt-no-match">לא נמצא מסמך תואם בפייפרלס.</p>}
                {matches.length > 0 && (
                  <ul className="space-y-1.5" data-testid="receipt-matches">
                    {matches.map((m) => (
                      <li key={m.number} className="flex items-center justify-between gap-2 rounded border p-2 text-sm">
                        <span>חשבונית מס/קבלה <b>{m.number}</b> · {dmy(m.date)} · {money(m.amount_agorot)} + מע&quot;מ</span>
                        <Button size="sm" disabled={busyAction !== null} onClick={() => void confirmMatch(m)} data-testid="receipt-confirm-match">
                          {busyAction === 'confirm:' + m.number ? 'שומר…' : 'זה המסמך'}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {recWarning && matches.length === 0 && <p className="text-xs text-amber-800">{recWarning}</p>}
                {message && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert">{message}</div>}
                <div className="rounded border border-dashed p-2.5 text-sm space-y-1.5">
                  <p className="text-muted-foreground">{matches.length > 0 ? 'אף מסמך אינו המסמך הנכון?' : 'אפשר לאפשר הפקה חוזרת.'} ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת</p>
                  <Button size="sm" variant="outline" disabled={busyAction !== null} onClick={() => void markFailed()} data-testid="receipt-mark-failed">
                    {busyAction === 'failed' ? 'שומר…' : 'לא הופק מסמך — אפשר הפקה חוזרת'}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* SUCCESS */}
        {phase === 'done' && done && (
          <div className="space-y-3" data-testid="receipt-success">
            <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <p className="font-semibold">חשבונית מס/קבלה {done.receipt_number} הופקה בפייפרלס</p>
              <p>תאריך המסמך {dmy(done.receipt_date)} · תאריך תשלום {dmy(done.payment_date)} · החיוב סומן "שולם" · המסמך לא נשלח ללקוח</p>
            </div>
            <AllocationLine value={done.tax_confirm} amountAgorot={amountAgorot} testId="receipt-allocation-line" refresh={{
              kind: 'receipt', eventId: event.id, documentId: done.document_id ?? null,
              onRefreshed: async (d) => { setDone({ ...done, tax_confirm: d.tax_confirm, pdf_path: d.pdf_path ?? done.pdf_path }); await onChanged() },
            }} />
            {!done.pdf_path && (
              <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900" data-testid="receipt-pdf-missing">
                קובץ ה-PDF עדיין לא נשמר בקונסול{done.pdf_message ? ` (${done.pdf_message})` : ''}.
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {done.pdf_path ? (
                <Button size="sm" disabled={busyAction !== null} onClick={() => void download()} data-testid="receipt-download">
                  {busyAction === 'download' ? 'מכין…' : 'הורד חשבונית מס/קבלה'}
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={busyAction !== null} onClick={() => void fetchPdf()} data-testid="receipt-fetch-pdf">
                  {busyAction === 'fetch' ? 'מוריד…' : 'הורד PDF מפייפרלס'}
                </Button>
              )}
              {onSendToClient && done.pdf_path && (
                <Button size="sm" disabled={busyAction !== null || (allocMissing && !allocAck)} onClick={() => onSendToClient(done.receipt_number, allocMissing && allocAck)} data-testid="receipt-send-to-client" className="bg-purple-600 hover:bg-purple-700 text-white">
                  שלח ללקוח
                </Button>
              )}
            </div>
            {allocMissing && onSendToClient && done.pdf_path && <AllocationAck checked={allocAck} onChange={setAllocAck} testId="receipt-allocation-ack" />}
            {/* Phase 0: the public API cannot issue the receipt "from within" the bill, so Oren closes the bill in Paperless. */}
            <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-2" data-testid="receipt-close-bill">
              <p className="font-medium">נשאר לסגור את חשבון העסקה {event.invoice_number} בפייפרלס</p>
              <a href={bill.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-purple-700 underline" data-testid="receipt-bill-link">
                <ExternalLink className="h-3.5 w-3.5" />{bill.deep ? 'פתח בפייפרלס' : `פתח את רשימת המסמכים בפייפרלס וחפש את מספר ${event.invoice_number}`}
              </a>
              {bill.deep && <p className="text-xs" data-testid="receipt-bill-hint">תפריט הפעולות ← 'סגירת עסקה'</p>}
              <label className={cn('flex items-center gap-2', busyAction === 'closed' ? 'opacity-60' : 'cursor-pointer')}>
                <Checkbox checked={closedChecked} disabled={busyAction !== null} onCheckedChange={(v) => void toggleClosed(!!v)} data-testid="receipt-bill-closed" />
                <span>סגרתי בפייפרלס</span>
              </label>
            </div>
            {actionMsg && <p className="text-sm text-red-700" role="alert" data-testid="receipt-action-error">{actionMsg}</p>}
          </div>
        )}

        <DialogFooter className="sm:justify-start gap-2">
          {showForm && (
            <Button
              disabled={!(phase === 'ready' || phase === 'issue_error') || !!linesError || !preview}
              onClick={() => void issue()}
              data-testid="receipt-confirm-issue"
              className="bg-purple-600 hover:bg-purple-700 text-white"
            >
              {phase === 'issuing' ? 'מפיק…' : phase === 'issue_error' ? 'נסה שוב להפיק' : 'הפק חשבונית מס/קבלה'}
            </Button>
          )}
          {mode === 'issue' && phase === 'preview_error' && (
            <Button variant="outline" disabled={!lines || !!linesError} onClick={() => lines && void runPreview(lines)} data-testid="receipt-retry-preview">נסה שוב</Button>
          )}
          {mode === 'reconcile' && (phase === 'rec_idle' || phase === 'rec_error') && (
            <Button onClick={() => void search()} data-testid="receipt-check" className="bg-purple-600 hover:bg-purple-700 text-white">בדוק בפייפרלס</Button>
          )}
          <Button variant="outline" disabled={closeLocked} onClick={() => onOpenChange(false)} data-testid="receipt-close">סגור</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
