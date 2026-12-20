// Repair 45 — "הפקת חשבון עסקה בפייפרלס" (admin only). Two modes:
//  • issue     — console summary → Paperless PREVIEW (image + "מספר צפוי") → "הפק חשבון עסקה" → success actions.
//  • reconcile — for a row whose result is 'unknown': "בדוק בפייפרלס" (ONE search), pick the document or mark failed.
// Every Paperless-calling action is a single, user-initiated click. No polling, no automatic retry (D8).
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { fromAgorot } from '@/lib/finance'
import { MSG_ALLOCATION_AFTER_ISSUE, allocationMissing, vatAgorot } from '@/lib/paperlessBill'
import { AllocationAck, AllocationLine } from '@/components/AllocationNumber'
import {
  callPaperlessInvoice, downloadStoredInvoice,
  type IssueData, type PreviewData, type ReconcileMatch,
} from '@/lib/paperlessInvoice'
import { loadBillingReport, openBillingReportWindow } from '@/lib/billingReport'
import { cn } from '@/lib/utils'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' })
const money = (agorot: number) => ILS.format(fromAgorot(agorot))
const dmy = (iso: string | null) => {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'
}

export type IssueDialogEvent = {
  id: string
  transaction_id: string
  event_index: number
  amount: number | string
  description: string | null
  advance_applied: number | string | null
  /** Repair 60 — the Paperless document id already on the row (reconcile / success step "פתח בפייפרלס"). */
  paperless_document_id?: string | null
}

type Phase =
  | 'previewing' | 'ready' | 'preview_error' | 'issuing' | 'done' | 'issue_error' | 'unknown'
  | 'rec_idle' | 'rec_searching' | 'rec_results' | 'rec_error'

export default function PaperlessIssueDialog({
  open, onOpenChange, mode, event, clientName, cardName, taxId, itemLine, amountAgorot, onChanged, onSendToClient, warrantyLine = null,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  mode: 'issue' | 'reconcile'
  event: IssueDialogEvent
  clientName: string
  cardName: string | null
  taxId: string | null
  itemLine: string
  amountAgorot: number
  onChanged: () => void | Promise<unknown>
  /** Repair 46: after a successful issue, "שלח ללקוח" opens the e-mail dialog (needs the stored PDF).
   *  Repair 58: allocationAcked = the admin already ticked "בדקתי בפייפרלס" here (the send dialog does not ask again). */
  onSendToClient?: (invoiceNumber: string, allocationAcked?: boolean) => void
  /** Repair 83: guarantee-tied event → "תום אחריות: dd/MM/yyyy (בעוד N ימים)" in the confirm step */
  warrantyLine?: string | null
}) {
  const [phase, setPhase] = useState<Phase>(mode === 'issue' ? 'previewing' : 'rec_idle')
  const [preview, setPreview] = useState<PreviewData | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [done, setDone] = useState<IssueData | null>(null)
  const [matches, setMatches] = useState<ReconcileMatch[]>([])
  const [recWarning, setRecWarning] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [allocAck, setAllocAck] = useState(false) // Repair 58 — R2 guard confirm
  const startedFor = useRef<string | null>(null)

  const runPreview = async () => {
    setPhase('previewing'); setMessage(null)
    const r = await callPaperlessInvoice<PreviewData>({ action: 'preview', event_id: event.id })
    if (r.ok) { setPreview(r.data); setPhase('ready') } else { setMessage(r.error); setPhase('preview_error') }
  }

  // The preview is requested ONCE when the dialog opens (one user click → one Paperless call).
  useEffect(() => {
    if (!open) { startedFor.current = null; return }
    const key = `${mode}:${event.id}`
    if (startedFor.current === key) return
    startedFor.current = key
    setPreview(null); setMessage(null); setDone(null); setMatches([]); setRecWarning(null); setActionMsg(null); setAllocAck(false)
    if (mode === 'issue') { setPhase('previewing'); void runPreview() } else setPhase('rec_idle')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, event.id])

  const issue = async () => {
    setPhase('issuing'); setMessage(null)
    const r = await callPaperlessInvoice<IssueData>({ action: 'issue', event_id: event.id })
    if (r.ok) { setDone(r.data); setPhase('done'); await onChanged(); return }
    if (r.code === 'unknown' || r.code === 'network' || r.code === 'record_failed') {
      setMessage(r.error); setPhase('unknown'); await onChanged(); return
    }
    setMessage(r.error); setPhase('issue_error'); await onChanged()
  }

  const search = async () => {
    setPhase('rec_searching'); setMessage(null)
    const r = await callPaperlessInvoice<{ matches: ReconcileMatch[]; warning: string | null }>({ action: 'reconcile', event_id: event.id })
    if (r.ok) { setMatches(r.data.matches); setRecWarning(r.data.warning); setPhase('rec_results') } else { setMessage(r.error); setPhase('rec_error') }
  }
  const confirmMatch = async (m: ReconcileMatch) => {
    setBusyAction('confirm:' + m.number); setMessage(null)
    const r = await callPaperlessInvoice<IssueData>({
      action: 'reconcile', event_id: event.id, resolution: 'confirm',
      number: m.number, document_id: m.document_id, amount_agorot: m.amount_agorot, doc_date: m.date, url: m.url, tax_confirm: m.tax_confirm ?? null,
    })
    setBusyAction(null)
    if (r.ok) { setDone(r.data); setPhase('done'); await onChanged() } else setMessage(r.error)
  }
  const markFailed = async () => {
    setBusyAction('failed'); setMessage(null)
    const r = await callPaperlessInvoice({ action: 'reconcile', event_id: event.id, resolution: 'failed' })
    setBusyAction(null)
    if (r.ok) { await onChanged(); onOpenChange(false) } else setMessage(r.error)
  }

  const download = async () => {
    if (!done?.pdf_path) return
    setBusyAction('download'); setActionMsg(null)
    const err = await downloadStoredInvoice(done.pdf_path, done.invoice_number, clientName)
    setBusyAction(null)
    if (err) setActionMsg(err)
  }
  const fetchPdf = async () => {
    setBusyAction('fetch'); setActionMsg(null)
    const r = await callPaperlessInvoice<{ pdf_path: string }>({ action: 'fetch_pdf', event_id: event.id })
    setBusyAction(null)
    if (r.ok && done) { setDone({ ...done, pdf_path: r.data.pdf_path, pdf_message: null }); await onChanged() } else if (!r.ok) setActionMsg(r.error)
  }
  const report = async () => {
    if (!done) return
    setBusyAction('report'); setActionMsg(null)
    try {
      const data = await loadBillingReport([{
        id: event.id, transaction_id: event.transaction_id, event_index: event.event_index, amount: event.amount,
        description: event.description, invoice_number: done.invoice_number, advance_applied: event.advance_applied,
      }])
      if (!openBillingReportWindow(data)) setActionMsg('הדפדפן חסם את חלון ההדפסה — אפשר חלונות קופצים ונסה שוב')
    } catch {
      setActionMsg('לא ניתן להפיק את דוח החיוב כרגע — נסה שוב')
    } finally {
      setBusyAction(null)
    }
  }

  const vat = vatAgorot(amountAgorot)
  const allocMissing = !!done && allocationMissing(amountAgorot, done.tax_confirm)
  const closeLocked = phase === 'issuing' || phase === 'rec_searching'

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && closeLocked) return; onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-xl sm:max-w-xl max-h-[92vh] overflow-y-auto" data-testid="paperless-dialog">
        <DialogHeader>
          <DialogTitle>{mode === 'issue' ? 'הפקת חשבון עסקה בפייפרלס' : 'בדיקת הפקה בפייפרלס'}</DialogTitle>
          <DialogDescription>
            {mode === 'issue' ? 'המסמך יופק בפייפרלס ולא יישלח ללקוח' : 'תוצאת ההפקה האחרונה אינה ודאית — בדוק מול פייפרלס לפני כל הפקה חוזרת'}
          </DialogDescription>
        </DialogHeader>

        {/* Console summary — always shown */}
        <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1.5" data-testid="paperless-summary">
          <div className="flex justify-between gap-3"><span className="text-muted-foreground">כרטיס בפייפרלס</span>
            <span className="font-medium text-left" data-testid="paperless-card">{cardName ?? clientName}{taxId ? ` · ח.פ ${taxId}` : ''}</span></div>
          <div className="flex justify-between gap-3"><span className="text-muted-foreground">שורת הפריט</span>
            <span className="font-medium text-left" data-testid="paperless-item-line">{itemLine}</span></div>
          <div className="flex justify-between gap-3"><span className="text-muted-foreground">סכום לפני מע&quot;מ</span><span className="font-medium">{money(amountAgorot)}</span></div>
          <div className="flex justify-between gap-3"><span className="text-muted-foreground">מע&quot;מ 18%</span><span>{money(vat)}</span></div>
          <div className="flex justify-between gap-3 border-t pt-1.5"><span className="font-medium">סה&quot;כ כולל מע&quot;מ</span><span className="font-semibold">{money(amountAgorot + vat)}</span></div>
          {mode === 'issue' && warrantyLine && (
            <div className="flex justify-between gap-3 text-purple-800" data-testid="paperless-warranty-line"><span>{warrantyLine}</span></div>
          )}
          <p className="text-xs text-muted-foreground pt-1">המסמך יופק בפייפרלס ולא יישלח ללקוח</p>
          {mode === 'issue' && allocationMissing(amountAgorot, null) && (
            <p className="text-xs text-muted-foreground" data-testid="paperless-allocation-hint">{MSG_ALLOCATION_AFTER_ISSUE}</p>
          )}
        </div>

        {/* ISSUE: preview */}
        {mode === 'issue' && (phase === 'previewing' || phase === 'ready' || phase === 'preview_error' || phase === 'issuing' || phase === 'issue_error') && (
          <div className="space-y-2" data-testid="paperless-preview-area">
            {phase === 'previewing' && <p className="text-sm text-muted-foreground" data-testid="paperless-previewing">טוען תצוגה מקדימה מפייפרלס…</p>}
            {preview && (phase === 'ready' || phase === 'issuing' || phase === 'issue_error') && (
              <>
                <div className="max-h-[42vh] overflow-y-auto rounded border bg-white" data-testid="paperless-preview-frame">
                  <img src={preview.preview_url} alt="תצוגה מקדימה של חשבון העסקה" className="w-full" data-testid="paperless-preview-img" />
                </div>
                <p className="text-xs text-muted-foreground" data-testid="paperless-expected-number">
                  מספר צפוי: {preview.expected_number ?? '—'} <span>(תצוגה בלבד — המספר הסופי יינתן בעת ההפקה)</span>
                </p>
              </>
            )}
            {(phase === 'preview_error' || phase === 'issue_error') && message && (
              <div className="rounded border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert" data-testid="paperless-error">{message}</div>
            )}
          </div>
        )}

        {/* UNKNOWN after an issue attempt */}
        {phase === 'unknown' && (
          <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-1" role="alert" data-testid="paperless-unknown">
            <p className="font-medium">{message}</p>
            <p>הפעולה נחסמה עד לבדיקה. סגור חלון זה ולחץ "בדוק בפייפרלס" בשורה.</p>
          </div>
        )}

        {/* RECONCILE */}
        {mode === 'reconcile' && phase !== 'done' && (
          <div className="space-y-2" data-testid="paperless-reconcile-area">
            {(phase === 'rec_idle' || phase === 'rec_error') && (
              <p className="text-sm">הבדיקה פונה לפייפרלס פעם אחת ומחפשת מסמכי חשבון עסקה של הלקוח מאתמול עד מחר, בסכום זהה לסכום החיוב.</p>
            )}
            {phase === 'rec_searching' && <p className="text-sm text-muted-foreground" data-testid="paperless-searching">בודק בפייפרלס…</p>}
            {phase === 'rec_error' && message && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert" data-testid="paperless-error">{message}</div>}
            {phase === 'rec_results' && (
              <>
                {matches.length === 0 && <p className="text-sm" data-testid="paperless-no-match">לא נמצא מסמך תואם בפייפרלס.</p>}
                {matches.length > 0 && (
                  <ul className="space-y-1.5" data-testid="paperless-matches">
                    {matches.map((m) => (
                      <li key={m.number} className="flex items-center justify-between gap-2 rounded border p-2 text-sm">
                        <span>חשבון עסקה <b>{m.number}</b> · {dmy(m.date)} · {money(m.amount_agorot)} + מע&quot;מ</span>
                        <Button size="sm" disabled={busyAction !== null} onClick={() => void confirmMatch(m)} data-testid="paperless-confirm-match">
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
                  <Button size="sm" variant="outline" disabled={busyAction !== null} onClick={() => void markFailed()} data-testid="paperless-mark-failed">
                    {busyAction === 'failed' ? 'שומר…' : 'לא הופק מסמך — אפשר הפקה חוזרת'}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* SUCCESS */}
        {phase === 'done' && done && (
          <div className="space-y-3" data-testid="paperless-success">
            <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <p className="font-semibold">חשבון עסקה {done.invoice_number} הופק בפייפרלס</p>
              <p>תאריך הפקה {dmy(done.invoice_date)} · המספר והתאריך נשמרו בשורה · המסמך לא נשלח ללקוח</p>
            </div>
            <AllocationLine value={done.tax_confirm} amountAgorot={amountAgorot} refresh={{
              kind: 'bill', eventId: event.id, documentId: done.document_id ?? event.paperless_document_id ?? null,
              onRefreshed: async (d) => { setDone({ ...done, tax_confirm: d.tax_confirm, pdf_path: d.pdf_path ?? done.pdf_path }); await onChanged() },
            }} />
            {!done.pdf_path && (
              <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900" data-testid="paperless-pdf-missing">
                קובץ ה-PDF עדיין לא נשמר בקונסול{done.pdf_message ? ` (${done.pdf_message})` : ''}.
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {done.pdf_path ? (
                <Button size="sm" disabled={busyAction !== null} onClick={() => void download()} data-testid="paperless-download">
                  {busyAction === 'download' ? 'מכין…' : 'הורד חשבון עסקה'}
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={busyAction !== null} onClick={() => void fetchPdf()} data-testid="paperless-fetch-pdf">
                  {busyAction === 'fetch' ? 'מוריד…' : 'הורד PDF מפייפרלס'}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={busyAction !== null} onClick={() => void report()} data-testid="paperless-report-btn">
                {busyAction === 'report' ? 'מכין…' : 'דוח חיוב ללקוח'}
              </Button>
              {onSendToClient && done.pdf_path && (
                <Button size="sm" disabled={busyAction !== null || (allocMissing && !allocAck)} onClick={() => onSendToClient(done.invoice_number, allocMissing && allocAck)} data-testid="paperless-send-to-client" className="bg-purple-600 hover:bg-purple-700 text-white">
                  שלח ללקוח
                </Button>
              )}
            </div>
            {allocMissing && onSendToClient && done.pdf_path && <AllocationAck checked={allocAck} onChange={setAllocAck} />}
            {actionMsg && <p className="text-sm text-red-700" role="alert" data-testid="paperless-action-error">{actionMsg}</p>}
          </div>
        )}

        <DialogFooter className={cn('sm:justify-start gap-2')}>
          {mode === 'issue' && (phase === 'previewing' || phase === 'ready' || phase === 'issuing' || phase === 'issue_error') && (
            <Button
              disabled={phase !== 'ready' && phase !== 'issue_error'}
              onClick={() => void issue()}
              data-testid="paperless-confirm-issue"
              className="bg-purple-600 hover:bg-purple-700 text-white"
            >
              {phase === 'issuing' ? 'מפיק…' : phase === 'issue_error' ? 'נסה שוב להפיק' : 'הפק חשבון עסקה'}
            </Button>
          )}
          {mode === 'issue' && phase === 'preview_error' && (
            <Button variant="outline" onClick={() => void runPreview()} data-testid="paperless-retry-preview">נסה שוב</Button>
          )}
          {mode === 'reconcile' && (phase === 'rec_idle' || phase === 'rec_error') && (
            <Button onClick={() => void search()} data-testid="paperless-check" className="bg-purple-600 hover:bg-purple-700 text-white">בדוק בפייפרלס</Button>
          )}
          <Button variant="outline" disabled={closeLocked} onClick={() => onOpenChange(false)} data-testid="paperless-close">סגור</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
