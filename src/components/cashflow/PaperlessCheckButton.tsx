// Repair 86 — "בדוק מה חדש בפייפרלס": the button in the /cashflow header (all four tabs, admin desktop only by route) and the dialog
// that shows what the check found. Read-only: nothing is approved, matched or sent from here; "מצב" is the recon matcher's own answer.
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { usePaperlessCheck, type PaperlessCheckResult } from '@/hooks/usePaperlessCheck'
import { useReconResult } from '@/hooks/useReconResult'
import { decToAg, useReconData } from '@/lib/expenseReconData'
import { cooldownText, docOutcome, nothingNewText, removedText, resultTitle, type DocOutcome } from '@/lib/paperlessCheck'
import type { NewExpenseDoc } from '@/lib/paperlessExpenses'
import { cn } from '@/lib/utils'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const stamp = (ts: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]))
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}
type OpenRecon = (target: Record<string, string>) => void

export default function PaperlessCheckButton({ onOpenRecon }: { onOpenRecon: OpenRecon }) {
  const c = usePaperlessCheck()
  const waiting = !c.busy && c.waitMinutes > 0
  return (
    <div className="flex items-center gap-2" data-testid="paperless-check">
      <Button variant="outline" onClick={() => void c.run('click')} disabled={c.busy || waiting} data-testid="paperless-check-btn">
        {c.busy ? <><Loader2 className="size-4 animate-spin" /> בודק בפייפרלס…</> : <><RefreshCw className="size-4" /> בדוק מה חדש בפייפרלס</>}
      </Button>
      <div className="text-[11px] leading-tight text-muted-foreground">
        {c.clockLoaded && <p data-testid="paperless-check-last">{c.lastOkAt ? `עודכן לאחרונה ${stamp(c.lastOkAt)}` : 'טרם סונכרן'}</p>}
        {waiting && <p data-testid="paperless-check-wait">{cooldownText(c.waitMinutes)}</p>}
      </div>
      <Dialog open={c.dialogOpen && !!c.result} onOpenChange={(o) => { if (!o) c.closeDialog() }}>
        {c.result && <ResultDialog result={c.result} lastOkAt={c.lastOkAt} onClose={c.closeDialog} onOpenRecon={(t) => { c.closeDialog(); onOpenRecon(t) }} />}
      </Dialog>
    </div>
  )
}

function ResultDialog({ result: r, lastOkAt, onClose, onOpenRecon }: { result: PaperlessCheckResult; lastOkAt: string | null; onClose: () => void; onOpenRecon: OpenRecon }) {
  return (
    <DialogContent dir="rtl" className="sm:max-w-3xl" data-testid="paperless-check-result">
      <DialogHeader>
        <DialogTitle>{r.ok ? resultTitle(r.inserted) : 'הבדיקה בפייפרלס לא הצליחה'}</DialogTitle>
        <DialogDescription>
          {!r.ok ? `הבדיקה המוצלחת האחרונה: ${lastOkAt ? stamp(lastOkAt) : 'טרם סונכרן'}`
            : r.inserted === 0 ? nothingNewText(r.fetched) : 'לחיצה על שורה פותחת אותה בהתאמת הוצאות'}
        </DialogDescription>
      </DialogHeader>
      {!r.ok && <p className="text-sm text-destructive" role="alert" data-testid="paperless-check-error">{r.error}</p>}
      {r.ok && r.documents.length > 0 && <NewDocuments docs={r.documents} syncedAt={r.at} onOpenRecon={onOpenRecon} />}
      {r.ok && r.inserted > r.documents.length && <p className="text-xs text-muted-foreground" data-testid="paperless-check-more">מוצגים {r.documents.length} המסמכים החדשים ביותר מתוך {r.inserted}</p>}
      {r.ok && r.removed > 0 && <p className="text-sm" data-testid="paperless-check-removed">{removedText(r.removed)}</p>}
      <div className="flex justify-start"><Button variant="outline" onClick={onClose} data-testid="paperless-check-close">סגור</Button></div>
    </DialogContent>
  )
}

/** Mounted only when there is something to show — this is what loads the recon data on the other tabs. */
function NewDocuments({ docs, syncedAt, onOpenRecon }: { docs: NewExpenseDoc[]; syncedAt: number; onOpenRecon: OpenRecon }) {
  const data = useReconData()
  const { result } = useReconResult(data)
  // the documents and the covered months must have been read again after this sync
  const ready = !data.loading && !!result && data.expensesQ.dataUpdatedAt >= syncedAt && data.syncsQ.dataUpdatedAt >= syncedAt
  const failed = !ready && !!data.error
  const idOf = new Map((data.expensesQ.data ?? []).map((e) => [e.paperless_doc_id, e.id]))
  const outcomeOf = (d: NewExpenseDoc): DocOutcome | null => (ready && idOf.has(d.paperless_doc_id) ? docOutcome(result, idOf.get(d.paperless_doc_id)!) : null)
  return (
    <div className="max-h-[55vh] overflow-auto">
      <table className="w-full text-sm" data-testid="paperless-check-table">
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>{['תאריך', 'ספק', 'מספר מסמך', 'סכום (כולל מע״מ)', 'מצב'].map((h) => <th key={h} className="px-2 py-1.5 text-right font-medium">{h}</th>)}</tr>
        </thead>
        <tbody>
          {docs.map((d) => {
            const o = outcomeOf(d)
            const open = () => { if (o) onOpenRecon(o.target) }
            return (
              <tr key={d.paperless_doc_id} className={cn('border-t align-top', o && 'cursor-pointer hover:bg-muted/50')} onClick={open} tabIndex={o ? 0 : undefined}
                onKeyDown={(e) => { if (e.key === 'Enter') open() }} data-testid="paperless-check-row" data-status={o?.status ?? 'pending'}>
                <td className="px-2 py-1.5 tabular-nums">{dmy(d.doc_date)}</td>
                <td className="px-2 py-1.5">{d.supplier}</td>
                <td className="px-2 py-1.5 text-xs">{d.doc_number ?? '—'}</td>
                <td className="px-2 py-1.5 tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>{ILS.format(decToAg(d.amount_total) / 100)}</td>
                <td className="px-2 py-1.5" data-testid="paperless-check-status">{o?.text ?? (failed || ready ? 'לא ניתן לטעון את המצב' : 'מחשב…')}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
