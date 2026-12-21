// Repair 81 — "בדיקת הזנות" section of the התאמת הוצאות tab (above "מתועד"): the quality checks on the expense documents
// Oren typed into Paperless, for the documents dated in the tab's month. Findings are computed by the entry-checks edge fn
// (after every Paperless sync, once a day, and on "בדוק שוב"); here Oren reads them and either reports "תוקן בפייפרלס"
// (the next run after a sync closes it when the check passes) or "לא בעיה" (a short reason, remembered per document+check).
// Nothing here writes to Paperless.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, ChevronDown, ChevronLeft, Loader2, RefreshCw, Undo2, X } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { EC_TITLE, type EcCode } from '@/lib/entryChecks'
import { EC_KEYS, dismissCheck, reportFixed, runEntryChecks, undismissCheck, unreportFixed, useEntryCheckRun, useEntryChecks, type EntryCheckRow } from '@/lib/entryChecksData'
import { cn } from '@/lib/utils'

type Doc = { id: string; doc_date: string; supplier: string; doc_number: string | null; amount_total: number; vat: number; account_name: string | null; currency?: string | null }
const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (ag: number) => ILS.format(ag / 100)
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const stamp = (ts: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]))
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}

/** Repair 85: `focus` = "רק מה שחסר" — the settled findings ("לא בעיה" / תוקנו) are hidden; the open ones stay */
export default function EntryChecksSection({ month, monthLabel, docsById, focus = false }: { month: string; monthLabel: string; docsById: Map<string, Doc>; focus?: boolean }) {
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const checksQ = useEntryChecks()
  const runQ = useEntryCheckRun()
  const deep = params.get('ec') === '1'
  const [open, setOpen] = useState<boolean | null>(null)
  const [code, setCode] = useState<'all' | EcCode>('all')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [runMsg, setRunMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [dismissFor, setDismissFor] = useState<EntryCheckRow | null>(null)
  const [showDismissed, setShowDismissed] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const inMonth = useMemo(() => (checksQ.data ?? []).filter((r) => docsById.get(r.paperless_expense_id)?.doc_date.slice(0, 7) === month), [checksQ.data, docsById, month])
  const openRows = useMemo(() => inMonth.filter((r) => r.status === 'open').sort((a, b) =>
    (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1)
    || (docsById.get(b.paperless_expense_id)?.doc_date ?? '').localeCompare(docsById.get(a.paperless_expense_id)?.doc_date ?? '') || a.check_code.localeCompare(b.check_code)), [inMonth, docsById])
  const dismissed = inMonth.filter((r) => r.status === 'dismissed')
  const fixed = inMonth.filter((r) => r.status === 'fixed')
  const errors = openRows.filter((r) => r.severity === 'error').length
  const warnings = openRows.length - errors
  const codes = useMemo(() => [...new Set(openRows.map((r) => r.check_code))], [openRows])
  const shown = code === 'all' ? openRows : openRows.filter((r) => r.check_code === code)
  const isOpen = open ?? (deep || openRows.length > 0 || checksQ.isError)

  useEffect(() => { if (deep && ref.current && checksQ.data) ref.current.scrollIntoView({ block: 'start' }) }, [deep, checksQ.data])

  const refresh = () => { void qc.invalidateQueries({ queryKey: EC_KEYS.checks }); void qc.invalidateQueries({ queryKey: EC_KEYS.runs }) }
  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setErr(null)
    try { await fn(); refresh() } catch (e) { setErr(e instanceof Error ? e.message : 'שגיאה') } finally { setBusy(null) }
  }
  const rerun = async () => {
    setBusy('run'); setRunMsg(null)
    const r = await runEntryChecks('manual')
    setBusy(null)
    setRunMsg(r.ok ? { ok: true, text: `נבדק: ${r.open_errors ?? 0} שגיאות · ${r.open_warnings ?? 0} אזהרות פתוחות${r.new_count ? ` · ${r.new_count} חדשות` : ''}${r.closed ? ` · ${r.closed} נסגרו` : ''}` } : { ok: false, text: r.error ?? 'שגיאה' })
    refresh()
  }
  const last = runQ.data

  return (
    <Card data-testid="entry-checks" ref={ref} id="entry-checks">
      <CardContent className="space-y-2 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="flex cursor-pointer items-center gap-2 text-right" onClick={() => setOpen(!isOpen)} aria-expanded={isOpen} data-testid="entry-checks-toggle">
            {isOpen ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}
            <span className="font-semibold text-purple-900">בדיקת הזנות</span>
            <span className="text-sm text-muted-foreground" data-testid="entry-checks-counts">
              {checksQ.data ? <>· <span className={cn(errors > 0 && 'font-semibold text-red-700')}>{errors} שגיאות</span> · <span className={cn(warnings > 0 && 'font-medium text-amber-700')}>{warnings} אזהרות</span></> : checksQ.isError ? '· לא נטען' : '· …'}
            </span>
          </button>
          <span className="text-xs text-muted-foreground" data-testid="entry-checks-last">
            {checksQ.isLoading ? 'טוען…' : last?.finished_at ? `נבדק לאחרונה ${stamp(last.finished_at)}${last.status === 'error' ? ' — הבדיקה האחרונה נכשלה' : ''}` : 'טרם נבדק'}
          </span>
          <Button size="xs" variant="ghost" onClick={() => void rerun()} disabled={busy != null} data-testid="entry-checks-run">
            {busy === 'run' ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} בדוק שוב
          </Button>
          {runMsg && <span className={cn('text-xs', runMsg.ok ? 'text-green-700' : 'text-red-700')} role="status" data-testid="entry-checks-run-msg">{runMsg.text}</span>}
        </div>
        {isOpen && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">בדיקה של ההוצאות שהוזנו לפייפרלס עם תאריך מסמך ב{monthLabel}: סכום מול תשלום, מע"מ, כפילות, סעיף, תאריך ופרטי מול עסקי. הקונסול לא משנה דבר בפייפרלס — התיקון נעשה שם.</p>
            {checksQ.isError && <p className="text-sm text-red-700" role="alert" data-testid="entry-checks-error">לא ניתן לטעון את בדיקת ההזנות — <button type="button" className="cursor-pointer underline" onClick={() => void checksQ.refetch()}>נסה שוב</button></p>}
            {err && <p className="text-sm text-red-700" role="alert" data-testid="entry-checks-action-error">{err}</p>}
            {checksQ.isLoading && <p className="flex items-center gap-1 text-sm text-muted-foreground" data-testid="entry-checks-loading"><Loader2 className="size-3.5 animate-spin" /> טוען בדיקת הזנות…</p>}
            {checksQ.data && openRows.length === 0 && (
              <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800" data-testid="entry-checks-empty"><Check className="me-1 inline size-4" />לא נמצאו בעיות בהזנות של {monthLabel}{fixed.length ? ` · ${fixed.length} תוקנו` : ''}</p>
            )}
            {openRows.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select value={code} onChange={(e) => setCode(e.target.value as 'all' | EcCode)} aria-label="סוג בדיקה" data-testid="entry-checks-filter" className="h-7 rounded-md border bg-background px-2 text-xs">
                    <option value="all">כל הבדיקות ({openRows.length})</option>
                    {codes.map((c) => <option key={c} value={c}>{EC_TITLE[c]} ({openRows.filter((r) => r.check_code === c).length})</option>)}
                  </select>
                  {fixed.length > 0 && <span className="text-muted-foreground" data-testid="entry-checks-fixed-count">{fixed.length} תוקנו החודש</span>}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full table-fixed text-sm" data-testid="entry-checks-table">
                    <colgroup>
                      <col className="w-[5.25rem]" /><col className="w-[9rem]" /><col className="w-[5rem]" /><col className="w-[6rem]" />
                      <col className="hidden w-[5rem] xl:table-column" /><col className="hidden w-[7rem] xl:table-column" /><col /><col className="w-[7.5rem]" />
                    </colgroup>
                    <thead className="bg-muted/50 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-2 py-1.5 text-right font-medium">תאריך</th>
                        <th className="px-2 py-1.5 text-right font-medium">ספק</th>
                        <th className="px-2 py-1.5 text-right font-medium">מס' מסמך</th>
                        <th className="px-2 py-1.5 text-left font-medium">סכום</th>
                        <th className="hidden px-2 py-1.5 text-left font-medium xl:table-cell">מע"מ</th>
                        <th className="hidden px-2 py-1.5 text-right font-medium xl:table-cell">סעיף</th>
                        <th className="px-2 py-1.5 text-right font-medium">הבעיה · תיקון מוצע</th>
                        <th className="px-2 py-1.5 text-right font-medium">פעולות</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => {
                        const d = docsById.get(r.paperless_expense_id)
                        if (!d) return null
                        return (
                          <tr key={r.id} className="border-t align-top" data-testid="entry-check-row" data-code={r.check_code} data-severity={r.severity} data-id={r.id}>
                            <td className="px-2 py-1.5 tabular-nums">{dmy(d.doc_date)}</td>
                            <td className="px-2 py-1.5 [overflow-wrap:anywhere]">{d.supplier}
                              <span className="block text-[11px] text-muted-foreground xl:hidden">{d.account_name ?? '—'} · מע"מ <span dir="ltr">{money(d.vat)}</span></span>
                            </td>
                            <td className="px-2 py-1.5 tabular-nums [overflow-wrap:anywhere]">{d.doc_number ?? '—'}</td>
                            <td className="px-2 py-1.5 text-left tabular-nums" dir="ltr">{money(d.amount_total)}{d.currency ? <span className="block text-[10px] text-muted-foreground">{d.currency}</span> : null}</td>
                            <td className="hidden px-2 py-1.5 text-left tabular-nums xl:table-cell" dir="ltr">{money(d.vat)}</td>
                            <td className="hidden px-2 py-1.5 text-xs xl:table-cell">{d.account_name ?? '—'}</td>
                            <td className="px-2 py-1.5">
                              <span className={cn('me-1 inline-flex items-center gap-0.5 rounded px-1.5 text-[11px] font-medium', r.severity === 'error' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900')} data-testid="entry-check-chip">
                                {r.severity === 'error' ? 'שגיאה' : 'אזהרה'} · {EC_TITLE[r.check_code]}
                              </span>
                              <span className="block text-[13px] leading-snug [overflow-wrap:anywhere]" data-testid="entry-check-message">{r.message}</span>
                              {r.fix && <span className="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="entry-check-fix">{r.fix}</span>}
                              {r.fix_reported_at && (
                                <span className="mt-1 flex flex-wrap items-center gap-1 text-[11px]" data-testid="entry-check-fix-reported">
                                  <span className={cn('rounded px-1.5', r.recheck_failed_at ? 'bg-amber-100 text-amber-900' : 'bg-sky-50 text-sky-800')}>
                                    {r.recheck_failed_at ? `סומן כתוקן, אבל עדיין נמצא בבדיקה מ-${stamp(r.recheck_failed_at)}` : `סומן כתוקן ב-${stamp(r.fix_reported_at)} — ייבדק בסנכרון הבא`}
                                  </span>
                                  <button type="button" className="inline-flex cursor-pointer items-center gap-0.5 text-muted-foreground hover:underline" disabled={busy != null} onClick={() => void act(`u:${r.id}`, () => unreportFixed(r.id))} data-testid="entry-check-unfix"><Undo2 className="size-3" /> בטל</button>
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1.5">
                              <div className="flex flex-col items-stretch gap-1">
                                {!r.fix_reported_at && (
                                  <Button size="xs" variant="outline" disabled={busy != null} onClick={() => void act(`f:${r.id}`, () => reportFixed(r.id))} data-testid="entry-check-fixed">
                                    {busy === `f:${r.id}` ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />} תוקן בפייפרלס
                                  </Button>
                                )}
                                <Button size="xs" variant="ghost" disabled={busy != null} onClick={() => setDismissFor(r)} data-testid="entry-check-dismiss"><X className="size-3" /> לא בעיה</Button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {!focus && dismissed.length > 0 && (
              <div className="text-xs">
                <button type="button" className="flex cursor-pointer items-center gap-1 text-muted-foreground" onClick={() => setShowDismissed(!showDismissed)} aria-expanded={showDismissed} data-testid="entry-checks-dismissed-toggle">
                  {showDismissed ? <ChevronDown className="size-3.5" /> : <ChevronLeft className="size-3.5" />} סומנו "לא בעיה" ({dismissed.length})
                </button>
                {showDismissed && (
                  <ul className="mt-1 space-y-1">
                    {dismissed.map((r) => {
                      const d = docsById.get(r.paperless_expense_id)
                      return (
                        <li key={r.id} className="flex flex-wrap items-center gap-2 rounded bg-muted/40 px-2 py-1" data-testid="entry-check-dismissed" data-id={r.id}>
                          <span className="tabular-nums">{d ? dmy(d.doc_date) : ''}</span><span>{d?.supplier}</span><span className="text-muted-foreground">{EC_TITLE[r.check_code]}</span>
                          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">סיבה: {r.dismissed_reason}</span>
                          <button type="button" className="inline-flex cursor-pointer items-center gap-0.5 text-muted-foreground hover:underline" disabled={busy != null} onClick={() => void act(`r:${r.id}`, () => undismissCheck(r.id))} data-testid="entry-check-undismiss"><Undo2 className="size-3" /> החזר</button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
      <DismissDialog key={dismissFor?.id ?? 'none'} row={dismissFor} doc={dismissFor ? docsById.get(dismissFor.paperless_expense_id) ?? null : null} busy={busy != null} onClose={() => setDismissFor(null)}
        onSave={(row, reason) => void act(`d:${row.id}`, async () => { await dismissCheck(row.id, reason); setDismissFor(null) })} />
    </Card>
  )
}

function DismissDialog({ row, doc, busy, onClose, onSave }: { row: EntryCheckRow | null; doc: Doc | null; busy: boolean; onClose: () => void; onSave: (r: EntryCheckRow, reason: string) => void }) {
  const [reason, setReason] = useState('')
  return (
    <Dialog open={!!row} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-md" data-testid="entry-check-dismiss-dialog">
        <DialogHeader>
          <DialogTitle>לא בעיה</DialogTitle>
          <DialogDescription>{doc ? `${doc.supplier} · ${doc.doc_number ?? '—'} · ${dmy(doc.doc_date)} — ` : ''}{row ? EC_TITLE[row.check_code] : ''}. הבדיקה לא תסמן את המסמך הזה שוב על אותה בעיה.</DialogDescription>
        </DialogHeader>
        {row && <p className="flex gap-1 rounded bg-muted/50 px-2 py-1 text-sm"><AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-700" />{row.message}</p>}
        <label className="space-y-1 text-sm">
          <span className="font-medium">סיבה קצרה</span>
          <textarea value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} rows={2} maxLength={300} data-testid="entry-check-dismiss-reason"
            className="w-full rounded-md border bg-background px-2 py-1 text-sm" placeholder='לדוגמה: "שתי רכישות שונות באותו יום"' />
        </label>
        <div className="flex justify-start gap-2">
          <Button onClick={() => row && onSave(row, reason)} disabled={busy || !reason.trim()} data-testid="entry-check-dismiss-save">{busy && <Loader2 className="size-4 animate-spin" />} שמור</Button>
          <Button variant="outline" onClick={onClose}>ביטול</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
