// Repair 82 — "התאמת הוצאות": the real invoice request (a DRAFT in Oren's Outlook, never sent by the console), the batch
// "הכן בקשות לכל החסרות", and "כללים שאישרת" (every rule that may decide alone, with its date and "בטל כלל").
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronLeft, Copy, ExternalLink, Loader2, Undo2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { JUDGEMENT_CATEGORIES, OREN_RULE_PRIORITY, ruleLabel, type ReconMovement } from '@/lib/expenseMatch'
import { AUTOMATIC_NOTE, CLIENT_NOTE, contactSourceText, isEmail, isNoReply, notFoundText, oldAddressNote, WEB_MAX_SUPPLIERS, type ContactCandidate } from '@/lib/supplierContact'
import {
  deleteAlias, deleteCategoryRule, draftInvoiceRequests, findSupplierContacts, revokeApproval, revokeRule,
  type ApprovalRow, type CategoryRuleRow, type ContactView, type ContactsAnswer, type DraftResult, type PaperlessExpenseView,
} from '@/lib/expenseReconData'
import { cn } from '@/lib/utils'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (ag: number) => ILS.format(ag / 100)
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const dayOf = (ts: string) => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
const CONTACT_CHUNK = 40, DRAFT_CHUNK = 30

const addrError = (a: string) => (!a.trim() ? 'הזן כתובת מייל' : !isEmail(a) ? 'כתובת לא תקינה' : isNoReply(a) ? 'זו כתובת no-reply — היא לא עונה' : null)

// ── Repair 87 ──
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
const STAGE_TEXT = { mail: 'מחפש במייל…', site: 'מחפש באתר הספק…', web: 'מחפש ברשת…' } as const
type Stage = keyof typeof STAGE_TEXT
const candText = (k: ContactCandidate) => contactSourceText({ source: k.source, source_detail: k.detail, source_date: k.date })
/** amber: an old address / an automatic sender / a client's contact */
function AddressNotes({ date, automatic, client }: { date?: string | null; automatic?: boolean; client?: boolean }) {
  const old = oldAddressNote({ source_date: date }, today())
  return <>
    {old && <span className="block text-xs text-amber-800" data-testid="request-old">{old}</span>}
    {automatic && <span className="block text-xs text-amber-800" data-testid="request-automatic">{AUTOMATIC_NOTE}</span>}
    {client && <span className="block text-xs text-amber-800" data-testid="request-client">{CLIENT_NOTE}</span>}
  </>
}
/** no address, but there is another way (or, next to an address: also a personal area) */
function OtherWays({ c, compact }: { c: ContactView; compact?: boolean }) {
  const link = (href: string, id: string) => <a href={href} target="_blank" rel="noreferrer" dir="ltr" className="inline-flex max-w-full items-center gap-1 break-all underline" data-testid={id}>{compact ? 'פתח' : href} <ExternalLink className="size-3 shrink-0" /></a>
  if (c.channel === 'portal') return null
  return <>
    {c.personal_area_url && <span className={cn('block text-sky-900', compact ? 'text-[11px]' : 'text-sm')} data-testid="request-personal-area">לספק הזה יש אזור אישי: {link(c.personal_area_url, 'request-personal-area-link')}</span>}
    {(c.channel === 'none' || c.automatic) && !c.personal_area_url && c.contact_page_url && <span className={cn('block text-sky-900', compact ? 'text-[11px]' : 'text-sm')} data-testid="request-contact-page">לספק הזה יש דף יצירת קשר: {link(c.contact_page_url, 'request-contact-page-link')}</span>}
  </>
}
const hasOtherWay = (c: ContactView) => !!(c.personal_area_url || c.contact_page_url)

function ContactLine({ c }: { c: ContactView }) {
  if (c.channel === 'portal') return (
    <div className="space-y-1 rounded-md border border-sky-200 bg-sky-50 p-2 text-sm" data-testid="request-portal">
      <p className="font-medium text-sky-900">הורד מהאזור האישי{c.source_detail ? ` של ${c.source_detail}` : ''}</p>
      {c.url && <a href={c.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sky-800 underline" data-testid="request-portal-link">{c.url} <ExternalLink className="size-3" /></a>}
      {!!c.steps?.length && <ol className="list-decimal ps-5 text-xs text-sky-900">{c.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
    </div>
  )
  if (c.channel === 'none') return hasOtherWay(c) ? <OtherWays c={c} /> : <p className="text-sm text-amber-800" data-testid="request-none">{notFoundText(c.checked)}</p>
  if ((c.candidates?.length ?? 0) > 1) return <OtherWays c={c} /> // the list below carries the sources
  return <div><p className="text-xs text-muted-foreground" data-testid="request-source">{contactSourceText(c)}</p><AddressNotes date={c.source_date} automatic={c.automatic} client={c.candidates?.[0]?.client} /><OtherWays c={c} /></div>
}

/** one supplier, stage by stage: the server answers which stage is left (checked.next), so the text shows only what really runs */
async function searchByStages(key: string, refresh: boolean, job: { stopped: boolean }, onStage: (s: Stage) => void): Promise<{ r: ContactsAnswer; mailError: string | null }> {
  let r = await findSupplierContacts([key], { refresh, stage: 'mail' })
  let mailError = r.mail_error ?? null
  for (let i = 0; i < 2 && !job.stopped; i++) {
    const next = r.ok ? r.contacts?.[0]?.checked?.next : null
    if (!next) break
    onStage(next)
    r = await findSupplierContacts([key], { refresh, stage: next })
    mailError ??= r.mail_error ?? null
  }
  return { r, mailError }
}
/** "בקש חשבונית מהספק" for one row (+ the same supplier's other open rows of the month, all ticked) */
export function RequestDialog({ m, siblings, text, onClose, onMark, onDrafted, busy }: {
  m: ReconMovement | null; siblings: ReconMovement[]; text: string; onClose: () => void; onMark: (m: ReconMovement) => void; onDrafted: (ids: string[]) => void; busy: boolean
}) {
  const [copied, setCopied] = useState(false)
  const [contact, setContact] = useState<ContactView | null>(null)
  const [stage, setStage] = useState<Stage | null>(m ? 'mail' : null) // Repair 87: the stage that is really running
  const [mailErr, setMailErr] = useState<string | null>(null)
  const loading = stage != null
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [to, setTo] = useState('')
  const [lang, setLang] = useState<'he' | 'en'>('he')
  // the host remounts the dialog per row (key) — the state starts fresh
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries((m ? [m, ...siblings] : []).map((x) => [x.id, true])))
  const [sending, setSending] = useState(false)
  const [res, setRes] = useState<DraftResult | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const rows = useMemo(() => (m ? [m, ...siblings.filter((x) => x.id !== m.id)] : []), [m, siblings])
  const job = useRef<{ stopped: boolean } | null>(null) // the running search; a newer one / a closed dialog stops it
  const start = (key: string, refresh: boolean) => {
    if (job.current) job.current.stopped = true
    const j: { stopped: boolean } = { stopped: false }
    job.current = j
    void searchByStages(key, refresh, j, setStage).then(({ r, mailError }) => {
      if (j.stopped) return
      setStage(null); setMailErr(mailError)
      const c = r.contacts?.[0]
      if (!r.ok || !c) { setLoadErr(r.error ?? 'לא ניתן לחפש כתובת כרגע'); return }
      setContact(c); setTo(c.address ?? ''); setLang(c.foreign_supplier ? 'en' : 'he')
    })
    return j
  }
  const key = m?.merchant_norm ?? null
  const load = (refresh = false) => { if (!key) return; setStage('mail'); setLoadErr(null); setMailErr(null); start(key, refresh) }
  useEffect(() => {
    if (!key) return
    const j = start(key, false)
    return () => { j.stopped = true }
  }, [key])
  const ids = rows.filter((x) => picked[x.id]).map((x) => x.id)
  const total = rows.filter((x) => picked[x.id]).reduce((s, x) => s + x.amount, 0)
  const aErr = addrError(to)
  const draft = async () => {
    if (!m || aErr || !ids.length) return
    setSending(true); setErr(null)
    const r = await draftInvoiceRequests([{ supplier_key: m.merchant_norm, movement_ids: ids, to: to.trim(), lang }])
    setSending(false)
    const g = r.results?.[0]
    if (!r.ok || !g) { setErr(r.error ?? 'יצירת הטיוטה נכשלה'); return }
    if (!g.ok) { setErr(g.error ?? 'יצירת הטיוטה נכשלה'); return }
    setRes(g); onDrafted(ids)
  }
  const close = () => { onClose(); setCopied(false) }
  return (
    <Dialog open={!!m} onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent dir="rtl" className="sm:max-w-2xl" data-testid="recon-request-dialog">
        <DialogHeader>
          <DialogTitle>בקשת חשבונית מהספק</DialogTitle>
          <DialogDescription>הקונסול מכין טיוטה בתיקיית הטיוטות באאוטלוק שלך — שום דבר לא נשלח. אתה עובר עליה ושולח.</DialogDescription>
        </DialogHeader>
        {m && <div className="space-y-3">
          <div className="space-y-1" data-testid="request-rows">
            <p className="text-sm font-medium">{m.description.trim()}</p>
            {rows.map((x) => (
              <label key={x.id} className="flex cursor-pointer items-center gap-2 text-sm" data-testid="request-row">
                <input type="checkbox" checked={!!picked[x.id]} onChange={(e) => setPicked((p) => ({ ...p, [x.id]: e.target.checked }))} disabled={!!res} />
                <span className="tabular-nums">{dmy(x.txn_date)}</span><span dir="ltr" className="tabular-nums">{money(x.amount)}</span>
              </label>
            ))}
            {rows.length > 1 && <p className="text-xs text-muted-foreground">מייל אחד עם טבלה · סה״כ {money(total)}</p>}
          </div>
          {loading && <p className="flex items-center gap-1 text-sm text-muted-foreground" data-testid="request-loading"><Loader2 className="size-4 animate-spin" /> {STAGE_TEXT[stage]}</p>}
          {loadErr && <p className="text-sm text-red-700" role="alert" data-testid="request-load-error">{loadErr} <Button size="xs" variant="ghost" onClick={() => load()}>נסה שוב</Button></p>}
          {mailErr && <p className="text-xs text-amber-800" data-testid="request-mail-error">חיפוש במייל לא זמין: {mailErr}</p>}
          {contact && !loading && <ContactLine c={contact} />}
          {contact && !loading && !res && contact.channel === 'email' && (contact.candidates?.length ?? 0) > 1 && (
            <div className="space-y-1" role="radiogroup" aria-label="כתובות שמצאתי" data-testid="request-candidates">
              {contact.candidates!.map((k) => (
                <label key={k.address} className="flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-sm" data-testid="request-candidate">
                  <input type="radio" name="request-candidate" className="mt-1" checked={to.trim().toLowerCase() === k.address} onChange={() => setTo(k.address)} />
                  <span className="min-w-0"><span dir="ltr" className="block break-all text-right">{k.address}</span>
                    <span className="block break-words text-xs text-muted-foreground" data-testid="request-source">{candText(k)}</span><AddressNotes date={k.date} automatic={k.automatic} client={'client' in k && !!k.client} /></span>
                </label>
              ))}
            </div>
          )}
          {contact && contact.channel !== 'portal' && !res && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs">כתובת הספק
                <input dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} placeholder="billing@supplier.co.il" className="h-8 rounded-md border bg-background px-2 text-sm" data-testid="request-to" />
              </label>
              <select value={lang} onChange={(e) => setLang(e.target.value as 'he' | 'en')} aria-label="שפה" className="h-8 rounded-md border bg-background px-2 text-sm" data-testid="request-lang">
                <option value="he">עברית</option><option value="en">English</option>
              </select>
              <Button size="xs" variant="ghost" onClick={() => load(true)} disabled={loading} data-testid="request-refresh">חפש שוב</Button>
            </div>
          )}
          {contact && contact.channel !== 'portal' && !res && to && aErr && <p className="text-xs text-red-700" data-testid="request-to-error">{aErr}</p>}
          {res && <p className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900" role="status" data-testid="request-drafted">
            טיוטה מחכה באאוטלוק · {res.to}{res.web_link && <> · <a href={res.web_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium underline">פתח את הטיוטה <ExternalLink className="size-3" /></a></>}</p>}
          {err && <p className="text-sm text-red-700" role="alert" data-testid="request-error">{err}</p>}
          <details className="text-sm">
            <summary className="cursor-pointer text-xs text-muted-foreground">הנוסח להעתקה (כמו קודם)</summary>
            <textarea readOnly value={text} rows={6} className="mt-1 w-full rounded-md border bg-muted/30 p-2 text-sm" data-testid="recon-request-text" />
          </details>
        </div>}
        <div className="flex flex-wrap justify-start gap-2">
          {contact && contact.channel !== 'portal' && !res && <Button disabled={busy || sending || !!aErr || !ids.length} onClick={() => void draft()} data-testid="request-draft">
            {sending ? <Loader2 className="size-4 animate-spin" /> : null} צור טיוטה באאוטלוק</Button>}
          <Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false)) }} data-testid="recon-request-copy"><Copy className="size-4" /> {copied ? 'הועתק ✓' : 'העתק'}</Button>
          {!res && <Button variant="outline" disabled={busy} onClick={() => m && onMark(m)} data-testid="recon-request-mark">סמן כנשלחה בקשה</Button>}
          <Button variant="ghost" onClick={close}>סגור</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** every supplier of the click: the server searches a few per call and answers `remaining` — asked again until nothing is left */
async function loadContacts(keys: string[], onProgress: (done: number) => void, alive: () => boolean): Promise<{ out: Record<string, ContactView>; error: string | null }> {
  const out: Record<string, ContactView> = {}
  let error: string | null = null, web = WEB_MAX_SUPPLIERS, todo = keys
  while (todo.length && alive()) {
    const r = await findSupplierContacts(todo.slice(0, CONTACT_CHUNK), { web_budget: web })
    if (!r.ok) { error = r.error ?? 'לא ניתן לחפש כתובות כרגע'; break }
    for (const c of r.contacts ?? []) out[c.supplier_key] = c
    if (r.mail_error) error = `חיפוש במייל לא זמין: ${r.mail_error}`
    web = r.web_off ? 0 : Math.max(0, web - (r.web_used ?? 0))
    const left = todo.filter((k) => !out[k])
    if (left.length === todo.length) { error ??= 'החיפוש נעצר לפני הסוף — סגור ופתח שוב כדי להמשיך'; break } // no progress: never loop
    todo = left; onProgress(keys.length - left.length)
  }
  return { out, error }
}
/** where the address in the box came from (a typed one: "הוזן ידנית") */
function BatchSource({ c, to }: { c: ContactView; to: string }) {
  const a = to.trim().toLowerCase()
  const k = c.candidates?.find((x) => x.address === a) ?? (a === (c.address ?? '') ? { source: c.source, detail: c.source_detail ?? null, date: c.source_date ?? null, automatic: !!c.automatic } : null)
  return <span className="block break-words text-[11px] text-muted-foreground">{k ? contactSourceText({ source: k.source, source_detail: k.detail, source_date: k.date }) : 'הוזן ידנית'}{k && <AddressNotes date={k.date} automatic={k.automatic} client={'client' in k && !!k.client} />}</span>
}
type Group = { key: string; name: string; rows: ReconMovement[]; total: number }
/** "הכן בקשות לכל החסרות (N ספקים)": contacts for every supplier, then ONE draft per supplier with an e-mail channel */
/** mounted only while open (the host renders it conditionally) — the state starts fresh */
export function BatchRequestDialog({ open, onClose, monthLabel, rows, onDrafted }: { open: boolean; onClose: () => void; monthLabel: string; rows: ReconMovement[]; onDrafted: (ids: string[]) => void }) {
  // the rows as they were when the dialog opened: a refetch after the drafts (onDrafted) must not rebuild the list,
  // search the mailbox again and wipe the summary
  const [opened] = useState(rows)
  const groups = useMemo<Group[]>(() => {
    const g = new Map<string, Group>()
    for (const m of opened) {
      const x = g.get(m.merchant_norm) ?? { key: m.merchant_norm, name: m.description.trim(), rows: [], total: 0 }
      x.rows.push(m); x.total += m.amount; g.set(m.merchant_norm, x)
    }
    return [...g.values()].sort((a, b) => b.total - a.total)
  }, [opened])
  const [contacts, setContacts] = useState<Record<string, ContactView>>({})
  const [to, setTo] = useState<Record<string, string>>({})
  const [skip, setSkip] = useState<Record<string, boolean>>({})
  const [phase, setPhase] = useState<'loading' | 'ready' | 'drafting' | 'done'>('loading')
  const [err, setErr] = useState<string | null>(null)
  const [results, setResults] = useState<DraftResult[]>([])
  const [foundN, setFoundN] = useState(0)
  useEffect(() => {
    let alive = true
    void loadContacts(groups.map((g) => g.key), (n) => { if (alive) setFoundN(n) }, () => alive).then(({ out, error }) => {
      if (!alive) return
      if (error) setErr(error)
      setContacts(out); setTo(Object.fromEntries(Object.values(out).map((c) => [c.supplier_key, c.address ?? '']))); setPhase('ready')
    })
    return () => { alive = false }
  }, [groups])
  const emailGroups = groups.filter((g) => contacts[g.key] && contacts[g.key].channel !== 'portal' && !skip[g.key] && !addrError(to[g.key] ?? ''))
  const portals = groups.filter((g) => contacts[g.key]?.channel === 'portal')
  const draftAll = async () => {
    setPhase('drafting'); setErr(null)
    // manual addresses Oren typed are remembered first (the server also saves them with the draft)
    const all: DraftResult[] = []
    for (let i = 0; i < emailGroups.length; i += DRAFT_CHUNK) {
      const part = emailGroups.slice(i, i + DRAFT_CHUNK)
      const r = await draftInvoiceRequests(part.map((g) => ({ supplier_key: g.key, movement_ids: g.rows.map((x) => x.id), to: (to[g.key] ?? '').trim() })))
      if (!r.ok) { setErr(r.error ?? 'יצירת הטיוטות נכשלה'); break }
      all.push(...(r.results ?? []))
    }
    setResults(all)
    const ok = new Set(all.filter((x) => x.ok).map((x) => x.supplier_key))
    onDrafted(groups.filter((g) => ok.has(g.key)).flatMap((g) => g.rows.map((x) => x.id)))
    setPhase('done')
  }
  const resOf = (k: string) => results.find((x) => x.supplier_key === k)
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && phase !== 'drafting') onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-4xl" data-testid="recon-batch-dialog">
        <DialogHeader>
          <DialogTitle>בקשות חשבונית — {monthLabel}</DialogTitle>
          <DialogDescription>טיוטה אחת לכל ספק בתיקיית הטיוטות באאוטלוק (טבלה כשיש כמה חיובים). שום דבר לא נשלח — אתה שולח (א׳–ה׳ 09:00–17:00).</DialogDescription>
        </DialogHeader>
        {phase === 'loading' && <p className="flex items-center gap-1 py-6 text-sm text-muted-foreground" data-testid="batch-loading"><Loader2 className="size-4 animate-spin" /> מחפש כתובת לכל ספק…{foundN > 0 && ` (${foundN} מתוך ${groups.length})`}</p>}
        {err && <p className="text-sm text-red-700" role="alert" data-testid="batch-error">{err}</p>}
        {phase !== 'loading' && (
          <div className="max-h-[55vh] overflow-y-auto">
            <table className="w-full text-sm" data-testid="batch-table">
              <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>
                <th className="px-2 py-1 text-right font-medium">ספק</th><th className="w-24 px-2 py-1 text-right font-medium">חיובים</th>
                <th className="px-2 py-1 text-right font-medium">ערוץ / כתובת</th><th className="w-40 px-2 py-1 text-right font-medium">תוצאה</th></tr></thead>
              <tbody>
                {groups.map((g) => {
                  const c = contacts[g.key], r = resOf(g.key)
                  return (
                    <tr key={g.key} className="border-t align-top" data-testid="batch-row" data-channel={c?.channel ?? ''}>
                      <td className="px-2 py-1.5">{g.name}</td>
                      <td className="px-2 py-1.5 tabular-nums">{g.rows.length} · <span dir="ltr">{money(g.total)}</span></td>
                      <td className="px-2 py-1.5">
                        {!c ? <span className="text-xs text-muted-foreground">—</span> : c.channel === 'portal'
                          ? <span className="text-xs">הורד מהאזור האישי{c.url && <> · <a href={c.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">פתח <ExternalLink className="size-3" /></a></>}</span>
                          : <div className="space-y-0.5">
                              <input dir="ltr" value={to[g.key] ?? ''} disabled={phase !== 'ready'} onChange={(e) => setTo((t) => ({ ...t, [g.key]: e.target.value }))}
                                placeholder={c.channel === 'none' ? 'לא מצאתי כתובת — הוסף ידנית' : ''} className="h-7 w-full rounded-md border bg-background px-2 text-xs" data-testid="batch-to" />
                              {c.channel === 'none' && !to[g.key]
                                ? !hasOtherWay(c) && <span className="block text-[11px] text-muted-foreground">{notFoundText(c.checked)}</span>
                                : <BatchSource c={c} to={to[g.key] ?? ''} />}
                              {phase === 'ready' && c.candidates?.filter((k) => k.address !== (to[g.key] ?? '').trim().toLowerCase()).map((k) => (
                                <button key={k.address} type="button" className="block max-w-full cursor-pointer truncate text-right text-[11px] text-sky-800 underline" title={candText(k)} onClick={() => setTo((t) => ({ ...t, [g.key]: k.address }))} data-testid="batch-candidate">או: <span dir="ltr">{k.address}</span></button>
                              ))}
                              <OtherWays c={c} compact />
                            </div>}
                      </td>
                      <td className="px-2 py-1.5 text-xs">
                        {r ? (r.ok ? <span className="text-green-800" data-testid="batch-ok">טיוטה מחכה{r.web_link && <> · <a href={r.web_link} target="_blank" rel="noreferrer" className="underline">פתח</a></>}</span>
                          : <span className="text-red-700" data-testid="batch-fail">{r.error}</span>)
                          : c && c.channel !== 'portal' && phase === 'ready' && <label className="inline-flex cursor-pointer items-center gap-1"><input type="checkbox" checked={!skip[g.key]} onChange={(e) => setSkip((s) => ({ ...s, [g.key]: !e.target.checked }))} /> הכן</label>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {phase === 'done' && <p className="text-sm" role="status" data-testid="batch-summary">
          נוצרו {results.filter((x) => x.ok).length} טיוטות · נכשלו {results.filter((x) => !x.ok).length} · {portals.length} ספקים עם אזור אישי (להוריד משם)
          · {groups.filter((g) => contacts[g.key]?.channel === 'none' && !to[g.key]).length} בלי כתובת</p>}
        <div className="flex flex-wrap justify-start gap-2">
          {phase === 'ready' && <Button onClick={() => void draftAll()} disabled={!emailGroups.length} data-testid="batch-draft">צור {emailGroups.length} טיוטות באאוטלוק</Button>}
          {phase === 'drafting' && <Button disabled><Loader2 className="size-4 animate-spin" /> יוצר טיוטות…</Button>}
          <Button variant="ghost" onClick={onClose} disabled={phase === 'drafting'}>סגור</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

type SeriesRuleView = { id: string; supplier_key: string; paperless_expense_id: string; created_at: string }
type AliasView = { id: string; merchant_norm: string; supplier_key: string; supplier_name: string | null; created_at: string }
/** "כללים שאישרת": the only rules that may decide alone — each with its date and "בטל כלל" */
export function ApprovedRulesSection({ approvals, categoryRules, cats, seriesRules, aliases, expensesById, busy, act }: {
  approvals: ApprovalRow[]; categoryRules: CategoryRuleRow[]; cats: Map<string, string>; seriesRules: SeriesRuleView[]; aliases: AliasView[]
  expensesById: Map<string, PaperlessExpenseView>; busy: boolean; act: (key: string, fn: () => Promise<void>) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const items = useMemo(() => {
    const out: { key: string; kind: string; label: string; date: string; undo: () => Promise<void> }[] = []
    for (const a of approvals) if (!a.revoked_at) out.push({
      key: `a:${a.id}`, kind: a.kind === 'owner_transfer' ? 'משיכות בעלים' : a.kind === 'payroll' ? 'משכורות' : a.kind === 'auto_forward' ? 'העברה אוטומטית לפייפרלס' : 'כלל קטגוריה', // Repair 85
      label: a.label ?? (a.kind === 'owner_transfer' ? 'העברה לחשבון הפרטי = לא דורש חשבונית' : a.kind === 'payroll' ? 'תשלום משכורות = לא דורש חשבונית' : 'כלל קטגוריה'), date: a.approved_at, undo: () => revokeApproval(a.id),
    })
    for (const r of categoryRules) {
      const cat = cats.get(r.category_id) ?? ''
      if (r.priority >= OREN_RULE_PRIORITY && r.match_field === 'merchant' && r.created_by && JUDGEMENT_CATEGORIES.includes(cat))
        out.push({ key: `c:${r.id}`, kind: 'כלל בית עסק', label: ruleLabel({ pattern: r.pattern, match_field: r.match_field, category: cat }), date: r.created_at, undo: () => deleteCategoryRule(r.id) })
    }
    for (const s of seriesRules) {
      const e = expensesById.get(s.paperless_expense_id)
      out.push({ key: `s:${s.id}`, kind: 'אשר והחל', label: `${s.supplier_key} → חשבונית מרוכזת${e?.doc_number ? ` ${e.doc_number}` : ''}`, date: s.created_at, undo: () => revokeRule(s.id) })
    }
    for (const a of aliases) out.push({ key: `l:${a.id}`, kind: 'זה זה', label: `${a.merchant_norm} = ${a.supplier_name ?? a.supplier_key}`, date: a.created_at, undo: () => deleteAlias(a.id) })
    return out.sort((a, b) => b.date.localeCompare(a.date))
  }, [approvals, categoryRules, cats, seriesRules, aliases, expensesById])
  return (
    <Card data-testid="recon-section-rules">
      <CardContent className="space-y-2 py-3">
        <button type="button" className="flex w-full cursor-pointer items-center gap-2 text-right" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="recon-toggle-rules">
          {open ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}
          <span className="font-semibold">כללים שאישרת</span>
          <span className="text-sm text-muted-foreground">· {items.length}</span>
        </button>
        {open && <>
          <p className="text-xs text-muted-foreground">רק הכללים האלה מחליטים לבד. כל השאר מוצג כהצעה — אתה מאשר או דוחה.</p>
          {items.length === 0 && <p className="py-3 text-center text-sm text-muted-foreground" data-testid="rules-empty">אין כללים שאישרת</p>}
          <ul className="divide-y text-sm">
            {items.map((it) => (
              <li key={it.key} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="rule-item" data-key={it.key}>
                <span className={cn('rounded px-1.5 py-0.5 text-[11px]', 'bg-muted text-muted-foreground')}>{it.kind}</span>
                <span className="min-w-0 flex-1">{it.label}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{dmy(dayOf(it.date))}</span>
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(`undo-rule:${it.key}`, it.undo)} data-testid="rule-revoke"><Undo2 className="size-3" /> בטל כלל</Button>
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground"><Check className="size-3" /> ביטול כלל לא מוחק החלטות שכבר קיבלת על שורות — הוא רק מפסיק להחליט לבד.</p>
        </>}
      </CardContent>
    </Card>
  )
}
