// Repair 85 — two cards of "התאמת הוצאות":
//  • PaperlessRejectsCard "פייפרלס — נדחו לאחרונה: N": every answer of notifications@paperless.tax that was not ingested
//    (whoever sent the original — a supplier straight to the inbox, Oren by hand, or the console), with the one-click fix the
//    server chose: "העבר רק את הקובץ" / "פתח את הקישור להורדה" / "בקש PDF מהספק" (a DRAFT — never sent by the console).
//    Every fix is Oren's click; nothing is forwarded or decided alone.
//  • PortalsCard "פורטלים — N חשבוניות להורדה": the open charges whose supplier has a personal area, grouped per supplier,
//    + CSV. The console stores no password and never logs in anywhere.
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, Download, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { callInvoiceMail, IM_KEYS, useInboxEvents, type InboxEvent } from '@/lib/invoiceMailData'
import { FIX_LABEL, INBOX_RESULT_LABEL, rejectedOpen } from '@/lib/mailAutomation'
import { portalCsv, type PortalGroup } from '@/lib/reconFocus'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (ag: number) => ILS.format(ag / 100)
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const jdate = (ts: string) => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })

export function PaperlessRejectsCard({ onEntryChecks }: { onEntryChecks: () => void }) {
  const qc = useQueryClient()
  const q = useInboxEvents()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const rows = useMemo(() => rejectedOpen(q.data ?? [], new Date().toISOString()), [q.data])
  const refresh = () => { void qc.invalidateQueries({ queryKey: IM_KEYS.inbox }); void qc.invalidateQueries({ queryKey: ['invoice-mail'] }) }
  const call = async (key: string, body: Record<string, unknown>, okText: (d: Record<string, unknown>) => string) => {
    setBusy(key); setMsg(null)
    const r = await callInvoiceMail<Record<string, unknown>>(body, 120000)
    setBusy(null)
    setMsg(r.ok ? { ok: true, text: okText(r.data) } : { ok: false, text: r.error })
    refresh()
  }
  const scan = () => call('scan', { action: 'inbox_scan', force: true }, (d) => (d.skipped ? 'נבדק לפני רגע' : `נבדקו ${Number(d.scanned ?? 0)} תשובות · ${Number(d.added ?? 0)} חדשות`))
  const fix = (e: InboxEvent, kind: 'forward_file' | 'ask_pdf') => call(`fix:${e.id}`, { action: 'inbox_fix', event_id: e.id, kind },
    (d) => (kind === 'forward_file' ? `הקובץ ${String(d.file ?? '')} נשלח לתיבת פייפרלס` : 'טיוטת בקשה נוצרה בתיקיית הטיוטות באאוטלוק — אתה שולח'))
  const done = (e: InboxEvent, status: 'done' | 'dismissed') => call(`done:${e.id}`, { action: 'inbox_done', event_id: e.id, status }, () => (status === 'done' ? 'סומן כטופל' : 'סומן כלא רלוונטי'))

  return (
    <Card data-testid="recon-rejects">
      <CardContent className="space-y-2 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="flex cursor-pointer items-center gap-2 text-right" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="recon-rejects-toggle">
            {open ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}
            <span className="font-semibold">פייפרלס — נדחו לאחרונה: <span data-testid="recon-rejects-count">{q.isLoading ? '…' : rows.length}</span></span>
          </button>
          <span className="text-xs text-muted-foreground">כל תשובה של פייפרלס ב-30 הימים האחרונים שלא נקלטה — גם על מיילים שספקים שלחו ישירות</span>
          <Button size="xs" variant="ghost" className="ms-auto" disabled={busy != null} onClick={() => void scan()} data-testid="recon-rejects-scan">
            {busy === 'scan' ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} בדוק תשובות פייפרלס
          </Button>
        </div>
        {msg && <p className={msg.ok ? 'text-xs text-green-700' : 'text-xs text-red-700'} role="status" data-testid="recon-rejects-msg">{msg.text}</p>}
        {open && (q.isError
          ? <p className="text-sm text-red-700" data-testid="recon-rejects-error">לא ניתן לטעון את תשובות פייפרלס</p>
          : rows.length === 0
            ? <p className="text-sm text-muted-foreground" data-testid="recon-rejects-empty">אין דחיות ב-30 הימים האחרונים</p>
            : <ul className="space-y-2">
              {rows.map((e) => (
                <li key={e.id} className="space-y-1 rounded-md border p-2 text-sm" data-testid="recon-reject-row" data-result={e.result} data-fix={e.fix_kind ?? ''}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="tabular-nums">{dmy(jdate(e.received_at))}</span>
                    <span className={e.result === 'duplicate' ? 'rounded bg-violet-50 px-1.5 text-xs text-violet-900' : 'rounded bg-amber-50 px-1.5 text-xs text-amber-900'}>{e.result === 'duplicate' ? 'כבר בפייפרלס' : INBOX_RESULT_LABEL[e.result]}</span>
                    {e.original_sender && <span className="text-xs text-muted-foreground" dir="ltr">{e.original_sender}</span>}
                    {e.files.length > 0 && <span className="text-xs text-muted-foreground">· {e.files.map((f) => f.name).join(', ')}</span>}
                    {e.web_link && <a href={e.web_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-xs underline">התשובה <ExternalLink className="size-3" /></a>}
                  </div>
                  {e.original_subject && <div className="text-xs">המייל המקורי: {e.original_subject}{e.original_web_link && <> · <a href={e.original_web_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">פתח באאוטלוק <ExternalLink className="size-3" /></a></>}</div>}
                  <div className="flex flex-wrap items-center gap-1">
                    {e.result === 'duplicate' && <span className="text-xs text-violet-900">המסמך כבר בפייפרלס — ההתאמה בטווח הרחב (±₪5, ±60 יום) מוצגת בשורת החיוב</span>}
                    {e.result === 'no_document' && e.fix_kind === 'forward_file' && <Button size="xs" disabled={busy != null} onClick={() => void fix(e, 'forward_file')} data-testid="recon-fix-file">
                      {busy === `fix:${e.id}` && <Loader2 className="size-3 animate-spin" />}{FIX_LABEL.forward_file}{e.fix_detail?.attachment ? ` (${e.fix_detail.attachment})` : ''}</Button>}
                    {e.result === 'no_document' && e.fix_kind === 'open_link' && e.fix_detail?.url && <a href={e.fix_detail.url} target="_blank" rel="noreferrer" data-testid="recon-fix-link"
                      className="inline-flex h-6 items-center gap-1 rounded-md border px-2 text-xs font-medium hover:bg-muted">{FIX_LABEL.open_link} <ExternalLink className="size-3" /></a>}
                    {e.result === 'no_document' && e.fix_kind === 'open_link' && <span className="text-[11px] text-muted-foreground">הורד את החשבונית מהקישור (או מהאזור האישי של הספק) והעבר אותה לפייפרלס</span>}
                    {e.result === 'no_document' && e.fix_kind === 'ask_pdf' && <Button size="xs" variant="outline" disabled={busy != null} onClick={() => void fix(e, 'ask_pdf')} data-testid="recon-fix-ask">
                      {busy === `fix:${e.id}` && <Loader2 className="size-3 animate-spin" />}{FIX_LABEL.ask_pdf}</Button>}
                    {e.result === 'no_document' && e.fix_kind === 'ask_pdf' && <span className="text-[11px] text-muted-foreground">{e.fix_detail?.why === 'images_only' ? 'במייל יש רק תמונות בגוף ההודעה' : 'במייל אין קובץ חשבונית'} — נוצרת טיוטה באאוטלוק, אתה שולח</span>}
                    {e.result === 'no_document' && (e.fix_kind === 'not_found' || !e.fix_kind) && <span className="text-xs text-muted-foreground" data-testid="recon-fix-notfound">המייל המקורי לא נמצא בתיבה</span>}
                    {e.fix_result?.startsWith('failed') && <span className="text-xs text-red-700">הניסיון הקודם נכשל</span>}
                    <Button size="xs" variant="ghost" disabled={busy != null} onClick={() => void done(e, 'done')} data-testid="recon-reject-done">טופל</Button>
                    <Button size="xs" variant="ghost" disabled={busy != null} onClick={() => void done(e, 'dismissed')} data-testid="recon-reject-dismiss">לא רלוונטי</Button>
                  </div>
                </li>
              ))}
            </ul>)}
        {open && <p className="text-[11px] text-muted-foreground">נקלט לא טוב (סכום / ספק / מע״מ שגוי)? <button type="button" className="cursor-pointer underline" onClick={onEntryChecks} data-testid="recon-rejects-ec">ראה "בדיקת הזנות"</button></p>}
      </CardContent>
    </Card>
  )
}

export function PortalsCard({ groups }: { groups: PortalGroup[] }) {
  const [open, setOpen] = useState(false)
  const count = groups.reduce((s, g) => s + g.charges.length, 0)
  if (!count) return null
  const download = () => {
    const blob = new Blob([portalCsv(groups)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `פורטלים - חשבוניות להורדה ${jdate(new Date().toISOString())}.csv`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  return (
    <Card data-testid="recon-portals">
      <CardContent className="space-y-2 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="flex cursor-pointer items-center gap-2 text-right" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="recon-portals-toggle">
            {open ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}
            <span className="font-semibold">פורטלים — <span data-testid="recon-portals-count">{count}</span> חשבוניות להורדה</span>
          </button>
          <span className="text-xs text-muted-foreground">ספקים שהחשבונית שלהם נמצאת באזור האישי באתר · {groups.length} ספקים</span>
          <Button size="xs" variant="outline" className="ms-auto" onClick={download} data-testid="recon-portals-csv"><Download className="size-3" /> ייצוא CSV</Button>
        </div>
        {open && <div className="space-y-2">
          {groups.map((g) => (
            <div key={g.key} className="rounded-md border p-2 text-sm" data-testid="recon-portal-group">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{g.name}</span>
                <span className="text-xs text-muted-foreground">· {g.charges.length} · <span className="tabular-nums">{money(g.total)}</span></span>
                <a href={g.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-xs underline">הורד מהאזור האישי <ExternalLink className="size-3" /></a>
              </div>
              {g.steps.length > 0 && <ol className="mt-1 list-inside list-decimal text-[11px] text-muted-foreground">{g.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
              <ul className="mt-1 space-y-0.5 text-xs">
                {g.charges.map((c) => <li key={c.id} className="flex flex-wrap gap-2" data-testid="recon-portal-charge"><span className="tabular-nums">{dmy(c.date)}</span><span dir="ltr" className="tabular-nums">{money(c.amount)}</span><span>{c.card === 'בנק' ? 'בנק' : `כרטיס ${c.card}`}</span><span className="text-muted-foreground">{c.description}</span></li>)}
              </ul>
            </div>
          ))}
        </div>}
      </CardContent>
    </Card>
  )
}
