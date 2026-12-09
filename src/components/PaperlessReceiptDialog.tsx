// Repair 61 (replaces the Repair 56 issue dialog) — "חשבונית מס/קבלה — מסמך המשך בפייפרלס" (admin only).
// Oren 2026-12-09: a חשבונית מס/קבלה is ALWAYS a "מסמך המשך" of its חשבון עסקה, made in the Paperless web UI (that closes the
// bill and carries its allocation). The console never issues one; it shows the steps, links to the bill, and then LINKS the
// document Oren made: "קשר חשבונית מס/קבלה" = ONE documents.search → candidates → "זה המסמך" (server re-validates, no second
// Paperless call) → success (download / שלח ללקוח / allocation / the close-the-bill notice only when the bill is still open).
// An event with no חשבון עסקה number shows only "יש להפיק חשבון עסקה תחילה". Closing the dialog changes nothing.
import { useEffect, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { fromAgorot, toAgorot } from '@/lib/finance'
import { allocationMissing, vatAgorot } from '@/lib/paperlessBill'
import { AllocationAck, AllocationLine } from '@/components/AllocationNumber'
import {
  LINK_RECEIPT_LABEL, RECEIPT_CONTINUATION_TITLE, continuationSteps, paperlessBillLink, totalWithVatAgorot,
} from '@/lib/paperlessReceipt'
import {
  callPaperlessReceipt, downloadStoredReceipt, setBillClosedManually,
  type LinkCandidateView, type LinkSearchData, type ReceiptIssueData,
} from '@/lib/paperlessReceiptClient'
import { cn } from '@/lib/utils'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' })
const money = (agorot: number) => ILS.format(fromAgorot(agorot))
const dmy = (iso: string | null | undefined) => {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'
}

export type ReceiptDialogEvent = {
  id: string
  amount: number | string
  invoice_number: string | null
  payment_date?: string | null
  paperless_document_id?: string | null
}

type Phase = 'blocked' | 'idle' | 'searching' | 'results' | 'search_error' | 'linking' | 'done'

export default function PaperlessReceiptDialog({
  open, onOpenChange, event, clientName, cardName, taxId, itemLine, blockedReason, onChanged, onSendToClient,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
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
  const vat = vatAgorot(amountAgorot)
  const totalAgorot = totalWithVatAgorot(amountAgorot)
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState<string | null>(null)
  const [search, setSearch] = useState<LinkSearchData | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [done, setDone] = useState<ReceiptIssueData | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [allocAck, setAllocAck] = useState(false) // Repair 58 — R2 guard confirm
  const [closedChecked, setClosedChecked] = useState(false)
  const startedFor = useRef<string | null>(null)

  useEffect(() => {
    if (!open) { startedFor.current = null; return }
    if (startedFor.current === event.id) return
    startedFor.current = event.id
    setMessage(null); setSearch(null); setSelected(null); setDone(null); setActionMsg(null); setAllocAck(false); setClosedChecked(false)
    setPhase(blockedReason ? 'blocked' : 'idle')
  }, [open, event.id, blockedReason])

  // ONE Paperless call per click; no automatic retry.
  const runSearch = async () => {
    setPhase('searching'); setMessage(null); setSelected(null)
    const r = await callPaperlessReceipt<LinkSearchData>({ action: 'link_search', event_id: event.id })
    if (!r.ok) { setMessage(r.error); setPhase('search_error'); return }
    setSearch(r.data)
    const pre = r.data.preselect ? r.data.candidates.find((c) => c.number === r.data.preselect) : null
    setSelected(pre?.token ?? null)
    setPhase('results')
  }
  const confirm = async () => {
    if (!selected) return
    setPhase('linking'); setMessage(null)
    const r = await callPaperlessReceipt<ReceiptIssueData>({ action: 'link_confirm', event_id: event.id, token: selected })
    if (r.ok) { setDone(r.data); setClosedChecked(r.data.bill_closed === true); setPhase('done'); await onChanged(); return }
    setMessage(r.error); setPhase('results')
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

  const allocMissing = !!done && allocationMissing(amountAgorot, done.tax_confirm)
  const closeLocked = phase === 'searching' || phase === 'linking'
  // The bill's Paperless page: the console's own id, else the one the link search found for that bill number.
  const bill = paperlessBillLink(event.paperless_document_id ?? search?.bill_document_id ?? done?.bill_document_id ?? null)
  const steps = continuationSteps(event.invoice_number)
  const exact = search?.candidates.filter((c) => c.exact) ?? []
  const other = search?.candidates.filter((c) => !c.exact) ?? []
  const showSteps = phase !== 'blocked' && phase !== 'done'

  const candidateRow = (c: LinkCandidateView) => (
    <li key={c.token}>
      <label className={cn('flex cursor-pointer items-start gap-2 rounded border p-2 text-sm', selected === c.token ? 'border-purple-400 bg-purple-50' : 'hover:bg-muted/40')} data-testid="receipt-candidate" data-number={c.number}>
        <input type="radio" name={`receipt-candidate-${event.id}`} className="mt-1 accent-purple-600" checked={selected === c.token} disabled={phase === 'linking'}
          onChange={() => setSelected(c.token)} data-testid="receipt-candidate-radio" />
        <span className="space-y-0.5">
          <span className="block">
            חשבונית מס/קבלה <b>{c.number}</b> · {dmy(c.date)} · <span className="font-medium">{money(c.total_agorot)}</span> כולל מע&quot;מ
            {c.from_bill && <span className="mr-1.5 rounded bg-emerald-100 px-1 text-[11px] text-emerald-800" data-testid="receipt-candidate-from-bill">נוצרה מחשבון העסקה</span>}
          </span>
          <span className="block text-xs text-muted-foreground">
            {c.tax_confirm ? `מספר הקצאה: ${c.tax_confirm}` : 'ללא מספר הקצאה'}
            {!c.has_pdf && ' · ה-PDF לא זמין כרגע'}
          </span>
        </span>
      </label>
    </li>
  )

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && closeLocked) return; onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-2xl sm:max-w-2xl max-h-[92vh] overflow-y-auto" data-testid="receipt-dialog">
        <DialogHeader>
          <DialogTitle>{RECEIPT_CONTINUATION_TITLE}</DialogTitle>
          <DialogDescription>חשבונית מס/קבלה מופקת רק כמסמך המשך של חשבון העסקה בפייפרלס. הקונסול מקשר אותה לשורה וממשיך משם.</DialogDescription>
        </DialogHeader>

        {phase === 'blocked' && (
          <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert" data-testid="receipt-blocked">{blockedReason}</div>
        )}

        {phase !== 'blocked' && (
          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1.5" data-testid="receipt-summary">
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">כרטיס בפייפרלס</span>
              <span className="font-medium text-left" data-testid="receipt-card">{cardName ?? clientName}{taxId ? ` · ח.פ ${taxId}` : ''}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">חשבון עסקה</span><span className="font-medium" data-testid="receipt-bill-number">{event.invoice_number ?? '—'}</span></div>
            {itemLine && <div className="flex justify-between gap-3"><span className="text-muted-foreground">שורת הפריט</span>
              <span className="font-medium text-left" data-testid="receipt-item-line">{itemLine}</span></div>}
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">סכום לפני מע&quot;מ</span><span className="font-medium">{money(amountAgorot)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">מע&quot;מ 18%</span><span>{money(vat)}</span></div>
            <div className="flex justify-between gap-3 border-t pt-1.5"><span className="font-medium">סה&quot;כ כולל מע&quot;מ — הסכום להזנה בפייפרלס</span><span className="font-semibold" data-testid="receipt-total">{money(totalAgorot)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">תאריך תשלום שהוזן</span><span data-testid="receipt-payment-date">{dmy(event.payment_date)}</span></div>
          </div>
        )}

        {showSteps && (
          <div className="rounded-lg border p-3 text-sm" data-testid="receipt-steps">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <ol className="list-decimal space-y-1 pr-5">
                {steps.map((s, i) => <li key={i} data-testid={`receipt-step-${i + 1}`}>{s}</li>)}
              </ol>
              <a href={bill.url} target="_blank" rel="noopener noreferrer" data-testid="receipt-open-paperless"
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-purple-300 px-2.5 py-1.5 text-purple-700 hover:bg-purple-50">
                <ExternalLink className="h-3.5 w-3.5" />פתח בפייפרלס
              </a>
            </div>
            {!bill.deep && (
              <p className="mt-2 text-xs text-muted-foreground" data-testid="receipt-open-paperless-hint">הקישור פותח את רשימת המסמכים — חפש בה את חשבון העסקה {event.invoice_number}</p>
            )}
          </div>
        )}

        {/* LINK */}
        {showSteps && (
          <div className="space-y-2" data-testid="receipt-link-area">
            {phase === 'searching' && <p className="text-sm text-muted-foreground" data-testid="receipt-searching">מחפש בפייפרלס…</p>}
            {phase === 'search_error' && message && (
              <div className="rounded border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert" data-testid="receipt-error">{message}</div>
            )}
            {(phase === 'results' || phase === 'linking') && search && (
              <>
                {search.candidates.length === 0 && (
                  <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900" data-testid="receipt-no-match">{search.message}</div>
                )}
                {exact.length > 0 && (
                  <ul className="space-y-1.5" data-testid="receipt-candidates-exact">{exact.map(candidateRow)}</ul>
                )}
                {other.length > 0 && (
                  <div className="space-y-1.5" data-testid="receipt-candidates-other">
                    <p className="text-xs font-semibold text-muted-foreground">סכום שונה</p>
                    <ul className="space-y-1.5">{other.map(candidateRow)}</ul>
                  </div>
                )}
                {search.candidates.length > 0 && (
                  <p className="text-xs" data-testid="receipt-bill-state">
                    {search.bill_closed === true && <span className="text-emerald-800">חשבון העסקה {event.invoice_number} סגור בפייפרלס</span>}
                    {search.bill_closed === false && <span className="text-amber-800">חשבון העסקה {event.invoice_number} עדיין פתוח בפייפרלס</span>}
                    {search.bill_closed === null && <span className="text-muted-foreground">מצב חשבון העסקה {event.invoice_number} בפייפרלס לא נמצא בחיפוש</span>}
                  </p>
                )}
                {message && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert" data-testid="receipt-error">{message}</div>}
              </>
            )}
          </div>
        )}

        {/* SUCCESS */}
        {phase === 'done' && done && (
          <div className="space-y-3" data-testid="receipt-success">
            <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <p className="font-semibold">חשבונית מס/קבלה {done.receipt_number} קושרה לשורה</p>
              <p>תאריך המסמך {dmy(done.receipt_date)} · תאריך תשלום {dmy(done.payment_date)} · החיוב סומן "שולם"</p>
            </div>
            {done.amount_mismatch && (
              <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900" data-testid="receipt-amount-mismatch">סכום המסמך שונה מהסכום הצפוי של החיוב ({money(totalAgorot)} כולל מע&quot;מ) — ודא שזה המסמך הנכון.</div>
            )}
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
            {done.bill_closed === true ? (
              <p className="text-sm text-emerald-800" data-testid="receipt-bill-closed-ok">חשבון העסקה {event.invoice_number} סגור בפייפרלס</p>
            ) : (
              // A continuation closes the bill; when the search still showed it open (or did not show it), say so.
              <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-2" data-testid="receipt-close-bill">
                <p className="font-medium">{done.bill_closed === false ? `חשבון העסקה ${event.invoice_number} עדיין פתוח בפייפרלס` : `לא ניתן היה לוודא שחשבון העסקה ${event.invoice_number} נסגר בפייפרלס`}</p>
                <a href={bill.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-purple-700 underline" data-testid="receipt-bill-link">
                  <ExternalLink className="h-3.5 w-3.5" />{bill.deep ? 'פתח בפייפרלס' : `פתח את רשימת המסמכים בפייפרלס וחפש את מספר ${event.invoice_number}`}
                </a>
                <label className={cn('flex items-center gap-2', busyAction === 'closed' ? 'opacity-60' : 'cursor-pointer')}>
                  <Checkbox checked={closedChecked} disabled={busyAction !== null} onCheckedChange={(v) => void toggleClosed(!!v)} data-testid="receipt-bill-closed" />
                  <span>סגרתי בפייפרלס</span>
                </label>
              </div>
            )}
            {actionMsg && <p className="text-sm text-red-700" role="alert" data-testid="receipt-action-error">{actionMsg}</p>}
          </div>
        )}

        <DialogFooter className="sm:justify-start gap-2">
          {(phase === 'idle' || phase === 'search_error' || phase === 'searching') && (
            <Button disabled={phase === 'searching'} onClick={() => void runSearch()} data-testid="receipt-link-search" className="bg-purple-600 hover:bg-purple-700 text-white">
              {phase === 'searching' ? 'מחפש…' : LINK_RECEIPT_LABEL}
            </Button>
          )}
          {(phase === 'results' || phase === 'linking') && search && search.candidates.length > 0 && (
            <Button disabled={!selected || phase === 'linking'} onClick={() => void confirm()} data-testid="receipt-link-confirm" className="bg-purple-600 hover:bg-purple-700 text-white">
              {phase === 'linking' ? 'שומר…' : 'זה המסמך'}
            </Button>
          )}
          {(phase === 'results' || phase === 'linking') && (
            <Button variant="outline" disabled={phase === 'linking'} onClick={() => void runSearch()} data-testid="receipt-link-research">חפש שוב</Button>
          )}
          <Button variant="outline" disabled={closeLocked} onClick={() => onOpenChange(false)} data-testid="receipt-close">סגור</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
