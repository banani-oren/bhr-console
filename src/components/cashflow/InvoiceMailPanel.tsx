// Repair 70 — "חשבוניות במייל" inside the התאמת הוצאות tab (admin, desktop). Additive: the Repair 69 lists are untouched.
//   • "חפש חשבוניות במייל" → invoice-mail-search 'search' (READ-ONLY on the mailbox) for the month's "חסרה חשבונית" charges
//   • found invoices: checkbox list + "העבר לפייפרלס (N)" → confirm dialog → 'forward' (only on this click; one attempt)
//   • "הכן מייל לעידית" → (first time: confirm her address) → a DRAFT in Oren's Outlook Drafts with the PDF; nothing is sent
//   • "שלח לי רשימת חוסרים" → ONE message to oren@banani-hr.com (Sun–Thu 09:00–17:00, else queued)
//   • banner when the Microsoft connection expired (monthly run / connection error)
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ExternalLink, FileText, Forward, Loader2, Mail, Search, Send } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { MovementResult } from '@/lib/expenseMatch'
import { cardLabel } from '@/lib/financeMoney'
import { reconPdfBytes, type ReconPdfData } from '@/lib/expenseReconPdf'
import { bytesToBase64 } from '@/lib/outlookMail'
import { callInvoiceMail, msExpired, useInvoiceMail, type InvoiceCandidate, type MonthSummary } from '@/lib/invoiceMailData'
import { stampJerusalem } from '@/lib/invoiceMail'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (ag: number) => ILS.format(ag / 100)
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const stamp = (ts: string) => stampJerusalem(new Date(ts))
const payer = (m: MovementResult['m']) => (m.source === 'bank' ? 'בנק' : cardLabel(`${m.source}:${m.account_ref}`))

export type MailRowState = { kind: 'forwarded' } | { kind: 'found'; c: InvoiceCandidate } | { kind: 'not_found' } | null

/** the mail state of every missing row (for the row line in the tab) */
export function useMailRowStates(month: string) {
  const im = useInvoiceMail(month)
  return useMemo(() => {
    const sent = new Set((im.forwardsQ.data ?? []).filter((f) => f.graph_status === 'sent').map((f) => f.movement_id))
    const out = new Map<string, MailRowState>()
    for (const c of im.candidatesQ.data ?? []) out.set(c.movement_id, sent.has(c.movement_id) ? { kind: 'forwarded' } : c.status === 'found' ? { kind: 'found', c } : { kind: 'not_found' })
    for (const id of sent) out.set(id, { kind: 'forwarded' })
    return out
  }, [im.candidatesQ.data, im.forwardsQ.data])
}

export default function InvoiceMailPanel({ month, monthLabel, missing, buildPdfData, onChanged }: {
  month: string
  monthLabel: string
  /** the month's "חסרה חשבונית" rows (status missing) */
  missing: MovementResult[]
  buildPdfData: () => ReconPdfData
  onChanged: () => void
}) {
  const qc = useQueryClient()
  const im = useInvoiceMail(month)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string; link?: string | null } | null>(null)
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set())
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [iditOpen, setIditOpen] = useState(false)

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['invoice-mail'] }); onChanged() }
  const sentFwd = useMemo(() => new Set((im.forwardsQ.data ?? []).filter((f) => f.graph_status === 'sent').map((f) => f.movement_id)), [im.forwardsQ.data])
  const candOf = useMemo(() => new Map((im.candidatesQ.data ?? []).map((c) => [c.movement_id, c])), [im.candidatesQ.data])
  const found = useMemo(() => missing.filter((x) => !sentFwd.has(x.m.id) && candOf.get(x.m.id)?.status === 'found').sort((a, b) => b.m.amount - a.m.amount), [missing, sentFwd, candOf])
  const forwarded = missing.filter((x) => sentFwd.has(x.m.id))
  const searched = missing.filter((x) => candOf.has(x.m.id)).length
  const notFound = missing.length - found.length - forwarded.length
  const chosen = found.filter((x) => !unchecked.has(x.m.id))
  const lastSearch = (im.runsQ.data ?? []).find((r) => r.month === month && (r.status === 'ok' || r.status === 'partial'))
  const expired = msExpired(im.runsQ.data ?? [], im.connQ.data ?? null)
  const lastList = (im.outboxQ.data ?? []).find((o) => o.kind === 'missing_list')
  const lastDraft = (im.outboxQ.data ?? []).find((o) => o.kind === 'idit_draft' && o.status === 'drafted')
  const settings = im.settingsQ.data

  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setMsg(null); try { await fn() } finally { setBusy(null); refresh() } }
  const search = () => run('search', async () => {
    const r = await callInvoiceMail<{ partial: boolean; summary: MonthSummary }>({ action: 'search', month, fresh: true })
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return }
    const s = r.data.summary
    setMsg({ ok: true, text: `${r.data.partial ? 'החיפוש לא הסתיים — לחץ שוב להמשך. ' : ''}נבדקו ${s.searched} חיובים · נמצאו במייל ${s.found.count} (${money(s.found.amount)}) · לא נמצאו ${s.notFound.count} (${money(s.notFound.amount)})` })
  })
  const doForward = () => run('forward', async () => {
    const r = await callInvoiceMail<{ sent: number; failed: number }>({ action: 'forward', movement_ids: chosen.map((x) => x.m.id) })
    setConfirmOpen(false)
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return }
    setUnchecked(new Set())
    setMsg(r.data.failed ? { ok: false, text: `הועברו ${r.data.sent} · ${r.data.failed} נכשלו — הן נשארות ברשימה (בדוק בפריטים שנשלחו לפני ניסיון נוסף)` } : { ok: true, text: `הועברו לפייפרלס ${r.data.sent} חשבוניות — ממתינות לקליטה (יסומנו ✓ בסנכרון הבא מפייפרלס)` })
  })
  const sendList = () => run('list', async () => {
    const r = await callInvoiceMail<{ sent?: boolean; queued?: boolean; send_after?: string; lines: number }>({ action: 'send_missing', month })
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return }
    setMsg(r.data.queued ? { ok: true, text: `מחוץ לשעות העבודה — הרשימה תישלח ב-${stamp(r.data.send_after!)}` } : { ok: true, text: `נשלחה אליך רשימת חוסרים (${r.data.lines} שורות)` })
  })
  const draft = () => run('draft', async () => {
    const pdf = bytesToBase64(await reconPdfBytes(buildPdfData()))
    const r = await callInvoiceMail<{ web_link: string | null; missing_kartesset: string[] }>({ action: 'draft_idit', month, pdf_b64: pdf })
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return }
    setMsg({ ok: true, text: 'הטיוטה מחכה בתיבת הטיוטות באאוטלוק — שום דבר לא נשלח', link: r.data.web_link })
  })
  const onDraftClick = () => { if (!settings?.idit_email || !settings.idit_confirmed_at) setIditOpen(true); else void draft() }

  if (im.loading) return <Card><CardContent className="py-4 text-sm text-muted-foreground" data-testid="im-loading">טוען חשבוניות במייל…</CardContent></Card>
  if (im.error) return <Card><CardContent className="py-4 text-sm text-red-700" data-testid="im-error">לא ניתן לטעון את נתוני החיפוש במייל</CardContent></Card>

  return (
    <Card data-testid="im-panel">
      <CardContent className="space-y-3 py-3">
        {expired && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert" data-testid="im-expired">
            <AlertTriangle className="size-4" />החיבור למיקרוסופט פג — חבר מחדש
            <Link to="/profile" className="font-medium underline" data-testid="im-reconnect">חבר מחדש</Link>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Mail className="size-4 text-muted-foreground" />
          <span className="font-semibold">חשבוניות במייל</span>
          <span className="text-sm text-muted-foreground" data-testid="im-counts">
            {searched === 0 ? `טרם נבדק · ${missing.length} חיובים חסרי חשבונית` : `נמצאו ${found.length} · הועברו ${forwarded.length} · לא נמצאו ${notFound}`}
            {lastSearch?.finished_at ? ` · נבדק ${stamp(lastSearch.finished_at)}` : ''}
          </span>
          <div className="ms-auto flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void search()} disabled={busy != null || missing.length === 0} data-testid="im-search">
              {busy === 'search' ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />} חפש חשבוניות במייל
            </Button>
            <Button size="sm" variant="outline" onClick={onDraftClick} disabled={busy != null} data-testid="im-draft">
              {busy === 'draft' ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />} הכן מייל לעידית
            </Button>
            <Button size="sm" variant="outline" onClick={() => void sendList()} disabled={busy != null || searched === 0} title={searched === 0 ? 'יש לחפש קודם במייל' : undefined} data-testid="im-send-list">
              {busy === 'list' ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} שלח לי רשימת חוסרים
            </Button>
          </div>
        </div>
        {(lastList || lastDraft) && (
          <p className="text-xs text-muted-foreground" data-testid="im-last">
            {lastList && (lastList.status === 'queued' ? `רשימת חוסרים תישלח ב-${stamp(lastList.send_after!)}` : lastList.status === 'sent' ? `רשימת חוסרים נשלחה ${stamp(lastList.sent_at ?? lastList.created_at)}` : `רשימת חוסרים: השליחה נכשלה ${stamp(lastList.created_at)}`)}
            {lastList && lastDraft ? ' · ' : ''}
            {lastDraft && <>טיוטה לעידית נוצרה {stamp(lastDraft.created_at)}{lastDraft.web_link && <> · <a href={lastDraft.web_link} target="_blank" rel="noreferrer" className="underline">פתח באאוטלוק</a></>}</>}
          </p>
        )}
        {msg && (
          <p className={msg.ok ? 'text-sm text-green-700' : 'text-sm text-red-700'} role="status" data-testid="im-msg">
            {msg.text}{msg.link && <> · <a href={msg.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline" data-testid="im-draft-link">פתח את הטיוטה <ExternalLink className="size-3" /></a></>}
          </p>
        )}

        {found.length > 0 && (
          <div className="space-y-2 rounded-md border border-sky-200 bg-sky-50/40 p-2" data-testid="im-found">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-sky-900">נמצאו במייל — ממתינות להעברה לפייפרלס · {found.length} · {money(found.reduce((s, x) => s + x.m.amount, 0))}</span>
              <Button size="sm" className="ms-auto" onClick={() => setConfirmOpen(true)} disabled={busy != null || chosen.length === 0} data-testid="im-forward">
                <Forward className="size-4" /> העבר לפייפרלס ({chosen.length})
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="im-found-table">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="w-8 px-2 py-1 text-right font-medium"><input type="checkbox" aria-label="בחר הכל" checked={chosen.length === found.length} onChange={(e) => setUnchecked(e.target.checked ? new Set() : new Set(found.map((x) => x.m.id)))} data-testid="im-check-all" /></th>
                    <th className="w-24 px-2 py-1 text-right font-medium">תאריך</th>
                    <th className="px-2 py-1 text-right font-medium">בית עסק</th>
                    <th className="w-28 px-2 py-1 text-right font-medium">כרטיס / בנק</th>
                    <th className="w-28 px-2 py-1 text-right font-medium">סכום</th>
                    <th className="px-2 py-1 text-right font-medium">המייל שנמצא</th>
                  </tr>
                </thead>
                <tbody>
                  {found.map((x) => {
                    const c = candOf.get(x.m.id)!
                    return (
                      <tr key={x.m.id} className="border-t align-top" data-testid="im-found-row" data-id={x.m.id}>
                        <td className="px-2 py-1.5"><input type="checkbox" aria-label={`בחר ${x.m.description.trim()}`} checked={!unchecked.has(x.m.id)} onChange={(e) => setUnchecked((u) => { const n = new Set(u); if (e.target.checked) n.delete(x.m.id); else n.add(x.m.id); return n })} data-testid="im-check" /></td>
                        <td className="px-2 py-1.5 tabular-nums">{dmy(x.m.txn_date)}</td>
                        <td className="px-2 py-1.5">{x.m.description.trim()}</td>
                        <td className="px-2 py-1.5 text-xs">{payer(x.m)}</td>
                        <td className="px-2 py-1.5 tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>{money(x.m.amount)}</td>
                        <td className="px-2 py-1.5 text-xs">
                          <span className="block" title={c.subject ?? ''}>{c.subject}</span>
                          <span className="block text-muted-foreground">{c.sender_name || c.sender}{c.received_at ? ` · ${dmy(c.received_at.slice(0, 10))}` : ''}{c.attachment_names.length ? ` · ${c.attachment_names.filter((n) => !/^(image\d+|~wrd)/i.test(n)).join(', ')}` : ''}</span>
                          {c.web_link && <a href={c.web_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-sky-800 underline" data-testid="im-open-mail">פתח באאוטלוק <ExternalLink className="size-3" /></a>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>

      <Dialog open={confirmOpen} onOpenChange={(o) => { if (!o) setConfirmOpen(false) }}>
        <DialogContent dir="rtl" className="sm:max-w-xl" data-testid="im-confirm">
          <DialogHeader>
            <DialogTitle>העברה לפייפרלס — {chosen.length} חשבוניות</DialogTitle>
            <DialogDescription>כל מייל יועבר כפי שהוא (עם הקבצים המצורפים) לתיבת ההוצאות של פייפרלס: <span dir="ltr" className="font-medium" data-testid="im-inbox">{settings?.paperless_inbox}</span>. ההעברה נעשית מתיבת המייל שלך ונשמרת בפריטים שנשלחו.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-[50vh] space-y-1 overflow-y-auto text-sm" data-testid="im-confirm-list">
            {chosen.map((x) => {
              const c = candOf.get(x.m.id)!
              return <li key={x.m.id} className="rounded border px-2 py-1" data-testid="im-confirm-row">{x.m.description.trim()} · {dmy(x.m.txn_date)} · <span dir="ltr">{money(x.m.amount)}</span><span className="block text-xs text-muted-foreground">{c.subject}</span></li>
            })}
          </ul>
          <div className="flex justify-start gap-2">
            <Button onClick={() => void doForward()} disabled={busy != null || chosen.length === 0} data-testid="im-confirm-go">{busy === 'forward' && <Loader2 className="size-4 animate-spin" />} העבר {chosen.length} לפייפרלס</Button>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>ביטול</Button>
          </div>
        </DialogContent>
      </Dialog>
      <IditDialog open={iditOpen} monthLabel={monthLabel} onClose={() => setIditOpen(false)} onConfirmed={() => { setIditOpen(false); refresh(); void draft() }} />
    </Card>
  )
}

/** First time only: find עידית's address in the mailbox (the כרטסת sender), Oren confirms or types it. */
function IditDialog({ open, monthLabel, onClose, onConfirmed }: { open: boolean; monthLabel: string; onClose: () => void; onConfirmed: () => void }) {
  const [loading, setLoading] = useState(false)
  const [cands, setCands] = useState<{ email: string; name: string; count: number; last: string }[] | null>(null)
  const [email, setEmail] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const find = async () => {
    setLoading(true); setErr(null)
    const r = await callInvoiceMail<{ candidates: { email: string; name: string; count: number; last: string }[] }>({ action: 'find_idit' }, 60000)
    setLoading(false)
    if (!r.ok) { setErr(r.error); setCands([]); return }
    setCands(r.data.candidates)
    if (r.data.candidates[0]) setEmail(r.data.candidates[0].email)
  }
  // search the mailbox once each time the dialog opens (Radix onOpenChange does not fire for a programmatic open)
  useEffect(() => {
    if (open && cands == null && !loading) void find()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setLoading(true); setErr(null)
    const r = await callInvoiceMail({ action: 'set_idit', email: email.trim(), name: cands?.find((c) => c.email === email.trim().toLowerCase())?.name ?? null }, 30000)
    setLoading(false)
    if (!r.ok) { setErr(r.error); return }
    onConfirmed()
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { onClose(); setCands(null); setErr(null) } }}>
      <DialogContent dir="rtl" className="sm:max-w-md" data-testid="im-idit-dialog">
        <DialogHeader>
          <DialogTitle>כתובת המייל של עידית</DialogTitle>
          <DialogDescription>הטיוטה של {monthLabel} תופנה לכתובת הזו. מאשרים פעם אחת — בפעם הבאה הטיוטה נוצרת מיד.</DialogDescription>
        </DialogHeader>
        {cands == null && !loading && <Button variant="outline" onClick={() => void find()} data-testid="im-idit-find">חפש בתיבת המייל</Button>}
        {loading && <p className="text-sm text-muted-foreground"><Loader2 className="me-1 inline size-4 animate-spin" />רגע…</p>}
        {cands && cands.length > 0 && (
          <div className="space-y-1" data-testid="im-idit-cands">
            <p className="text-xs text-muted-foreground">נמצא לפי מיילים עם "כרטסת":</p>
            {cands.map((c) => (
              <label key={c.email} className="flex cursor-pointer items-center gap-2 rounded border px-2 py-1 text-sm">
                <input type="radio" name="idit" checked={email === c.email} onChange={() => setEmail(c.email)} />
                <span>{c.name || c.email}</span><span dir="ltr" className="text-xs text-muted-foreground">{c.email}</span><span className="ms-auto text-xs text-muted-foreground">{c.count} מיילים</span>
              </label>
            ))}
          </div>
        )}
        {cands && cands.length === 0 && !err && <p className="text-sm text-muted-foreground" data-testid="im-idit-none">לא נמצאו מיילים עם "כרטסת" — הקלד את הכתובת</p>}
        <input dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" aria-label="כתובת מייל" className="h-9 w-full rounded-md border bg-background px-2 text-sm" data-testid="im-idit-email" />
        {err && <p className="text-sm text-red-700" role="alert">{err}</p>}
        <div className="flex justify-start gap-2">
          <Button disabled={loading || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())} onClick={() => void save()} data-testid="im-idit-save">אשר והכן טיוטה</Button>
          <Button variant="outline" onClick={onClose}>ביטול</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
