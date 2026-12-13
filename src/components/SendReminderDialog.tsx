// Repair 50 — "שלח תזכורת" (admin only): ONE payment reminder per client, covering that client's reminder-eligible late invoices,
// sent from Oren's own Outlook (oren@banani-hr.com, Microsoft Graph, saved to Sent Items) with each invoice's stored חשבון עסקה PDF.
// The console never sends on its own — Oren reviews the recipients + body here and presses "שלח". The server
// (send-payment-reminder) re-validates everything and builds the subject and attachment names. Texts/rules: src/lib/reminderEmail.ts.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { dedupeEmails, isValidEmail, splitEmails } from '@/lib/billingEmail'
import {
  buildReminderBody, defaultReminderLevel, dmyIso, isReminderEligible, noPdfNote, orderInvoices, reminderAmountText, reminderAttachmentName,
  reminderSubject, type ReminderInvoice, type ReminderLevel,
} from '@/lib/reminderEmail'
import { fetchReminderStats, lastReminderText, type ReminderStat } from '@/lib/emailLog'
import { jerusalemYearMonth } from '@/lib/finance'
import { sendPaymentReminder } from '@/lib/outlookMail'
import { REMINDER_STATS_KEY } from '@/hooks/useReminderStats'
import { ConnectOutlookButton, useMailConnection } from '@/components/OutlookConnectionSection'
import { NewChipMark, SaveRecipientsLine, SavedOnCard, useNewRecipients } from '@/components/NewRecipientsSave'

type Inv = ReminderInvoice & { daysLate: number; stat: ReminderStat | undefined }
type Loaded = { clientName: string; contact: string | null; recipients: string[]; invoices: Inv[]; /** Repair 75 */ cardEmail: string | null }

const dayNum = (iso: string) => Math.floor(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000)

async function loadContext(clientId: string): Promise<Loaded> {
  const today = jerusalemYearMonth().today
  const [{ data: client, error: cErr }, { data: deals, error: dErr }] = await Promise.all([
    supabase.from('clients').select('name, contact_name, email, paperless_client_id').eq('id', clientId).maybeSingle(),
    supabase.from('transactions').select('id').eq('client_id', clientId),
  ])
  if (cErr || dErr || !client) throw new Error('client')
  const ids = (deals ?? []).map((d: { id: string }) => d.id)
  let events: Array<{ id: string; invoice_number: string | null; invoice_date: string | null; due_date: string | null; amount: number | string; status: string; payment_date: string | null; receipt_number: string | null; paperless_pdf_path: string | null }> = []
  if (ids.length > 0) {
    const { data, error } = await supabase.from('billing_events')
      .select('id, invoice_number, invoice_date, due_date, amount, status, payment_date, receipt_number, paperless_pdf_path')
      .in('transaction_id', ids).eq('status', 'billed')
    if (error) throw error
    events = (data ?? []) as typeof events
  }
  const stats = await fetchReminderStats(supabase)
  let paperlessEmail: string | null = null
  if (client.paperless_client_id) {
    const { data: pc } = await supabase.from('paperless_clients').select('email').eq('sid', client.paperless_client_id).maybeSingle()
    paperlessEmail = pc?.email ?? null
  }
  const invoices: Inv[] = orderInvoices(
    events.filter((e) => isReminderEligible(e, today)).map((e) => ({
      id: e.id, invoice_number: String(e.invoice_number).trim(), invoice_date: e.invoice_date, due_date: e.due_date, amount: e.amount,
      hasPdf: !!(e.paperless_pdf_path ?? '').trim(), daysLate: dayNum(today) - dayNum(e.due_date as string), stat: stats.get(e.id),
    })),
  )
  return {
    clientName: client.name as string,
    contact: (client.contact_name as string | null) ?? null,
    recipients: dedupeEmails([...splitEmails(client.email as string | null), ...splitEmails(paperlessEmail)]),
    invoices,
    cardEmail: (client.email as string | null) ?? null,
  }
}

export default function SendReminderDialog({
  open, onOpenChange, clientId, preselectEventId = null, onSent,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  clientId: string
  /** Entry point 2 (דוחות חיוב row): only this invoice starts checked; the client's other eligible invoices start unchecked. */
  preselectEventId?: string | null
  onSent?: () => void | Promise<unknown>
}) {
  const qc = useQueryClient()
  const { data: conn, isLoading: connLoading } = useMailConnection(open)
  const [ctx, setCtx] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [recipients, setRecipients] = useState<string[]>([])
  const [addText, setAddText] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [manualLevel, setManualLevel] = useState<ReminderLevel | null>(null)
  const [body, setBody] = useState('')
  const [dirty, setDirty] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'sending' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ count: number; attached: number; warning?: string; saved?: string[]; saveWarning?: string | null } | null>(null)
  const startedFor = useRef<string | null>(null)
  const fresh = useNewRecipients(recipients, ctx?.cardEmail, !!ctx)

  useEffect(() => {
    if (!open) { startedFor.current = null; return }
    const key = `${clientId}|${preselectEventId ?? ''}`
    if (startedFor.current === key) return
    startedFor.current = key
    setCtx(null); setLoadError(null); setPhase('idle'); setError(null); setResult(null); setDirty(false); setManualLevel(null); setAddText(''); setAddError(null); fresh.reset()
    void loadContext(clientId).then((c) => {
      setCtx(c)
      setRecipients(c.recipients)
      setChecked(new Set(preselectEventId && c.invoices.some((i) => i.id === preselectEventId) ? [preselectEventId] : c.invoices.map((i) => i.id)))
    }).catch(() => setLoadError('לא ניתן לטעון את חשבונות הלקוח — נסה שוב'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, clientId, preselectEventId])

  const selected = useMemo(() => (ctx ? ctx.invoices.filter((i) => checked.has(i.id)) : []), [ctx, checked])
  const level: ReminderLevel = manualLevel ?? defaultReminderLevel(selected.map((i) => i.stat?.count ?? 0))
  const generated = useMemo(() => (selected.length ? buildReminderBody(level, selected) : ''), [selected, level])
  useEffect(() => { if (!dirty) setBody(generated) }, [generated, dirty])

  const addRecipients = (raw: string) => {
    const parts = raw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
    if (parts.length === 0) return true
    const bad = parts.find((p) => !isValidEmail(p))
    if (bad) { setAddError('כתובת מייל לא תקינה'); return false }
    setRecipients((r) => dedupeEmails([...r, ...parts]))
    setAddError(null); setAddText('')
    return true
  }

  const toggle = (id: string) => setChecked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const connected = !!conn?.connected && !conn.last_error
  const canSend = phase === 'idle' && !!ctx && connected && selected.length > 0 && recipients.length > 0 && body.trim().length > 0

  const send = async () => {
    if (!ctx) return
    let list = recipients
    if (addText.trim()) {
      if (!addRecipients(addText)) return
      list = dedupeEmails([...recipients, ...splitEmails(addText)])
    }
    setPhase('sending'); setError(null)
    const save = fresh.toSave(list)
    const r = await sendPaymentReminder({
      client_id: clientId, event_ids: selected.map((i) => i.id), to: list, body, level,
      ...(save.length > 0 ? { save_to_client: save, save_client_id: clientId } : {}),
    })
    if (!r.ok) { setError(r.error); setPhase('idle'); return }
    setResult({ count: r.data.count, attached: r.data.attached, warning: r.data.logged ? undefined : 'התזכורת נשלחה, אך לא נשמרה ברישום — "תזכורת אחרונה" לא תתעדכן', saved: r.data.saved_to_client, saveWarning: r.data.save_warning })
    setPhase('done')
    if (r.data.saved_to_client?.length) await qc.invalidateQueries({ queryKey: ['clients'] })
    await qc.invalidateQueries({ queryKey: REMINDER_STATS_KEY })
    await onSent?.()
  }

  const attachNames = selected.filter((i) => i.hasPdf).map((i) => reminderAttachmentName(i.invoice_number))

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && phase === 'sending') return; onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-2xl sm:max-w-2xl max-h-[92vh] overflow-y-auto" data-testid="reminder-dialog">
        <DialogHeader>
          <DialogTitle>תזכורת תשלום{ctx ? ` — ${ctx.clientName}` : ''}</DialogTitle>
          <DialogDescription>המייל יישלח מתיבת הדואר של oren@banani-hr.com וישמר ב"פריטים שנשלחו"</DialogDescription>
        </DialogHeader>

        {phase === 'done' && result ? (
          <div className="space-y-2 text-sm" data-testid="reminder-done">
            <div className="rounded border border-emerald-200 bg-emerald-50 p-3 font-medium text-emerald-900">נשלחה תזכורת על {result.count} {result.count === 1 ? 'חשבון' : 'חשבונות'}</div>
            {result.warning && <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900" role="alert">{result.warning}</div>}
            <SavedOnCard saved={result.saved} warning={result.saveWarning} testIdPrefix="reminder" />
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            {connLoading && <p className="text-muted-foreground">בודק חיבור לאאוטלוק…</p>}
            {!connLoading && !connected && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900" data-testid="reminder-not-connected">
                <span>{conn?.connected && conn.last_error ? 'החיבור לאאוטלוק פג — יש לחבר מחדש' : 'אאוטלוק לא מחובר'}</span>
                <ConnectOutlookButton reconnect={!!conn?.connected} />
              </div>
            )}
            {loadError && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert" data-testid="reminder-load-error">{loadError}</div>}
            {!ctx && !loadError && <p className="text-muted-foreground" data-testid="reminder-loading">טוען…</p>}
            {ctx && ctx.invoices.length === 0 && (
              <p className="py-4 text-center text-muted-foreground" data-testid="reminder-empty">אין חשבונות הזכאים לתזכורת ללקוח זה</p>
            )}

            {ctx && ctx.invoices.length > 0 && (
              <>
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">חשבונות לתזכורת</div>
                  <ul className="divide-y rounded border" data-testid="reminder-invoices">
                    {ctx.invoices.map((i) => (
                      <li key={i.id} className="flex items-start gap-2 p-2" data-testid="reminder-invoice">
                        <Checkbox checked={checked.has(i.id)} onCheckedChange={() => toggle(i.id)} className="mt-0.5" data-testid="reminder-invoice-check" aria-label={`כלול חשבון עסקה ${i.invoice_number}`} />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                            <span className="font-medium" dir="ltr">{i.invoice_number}</span>
                            <span className="text-xs text-muted-foreground">הופק {dmyIso(i.invoice_date)}</span>
                            <span className="text-xs font-medium">{reminderAmountText(i.amount)}</span>
                            <span className="text-xs text-muted-foreground">מועד תשלום {dmyIso(i.due_date)}</span>
                            <span className="text-xs text-red-600">{i.daysLate} ימי איחור</span>
                          </div>
                          <div className="text-[11px] text-muted-foreground" data-testid="reminder-last">{lastReminderText(i.stat)}</div>
                          {!i.hasPdf && <div className="text-[11px] text-amber-700" data-testid="reminder-no-pdf">{noPdfNote(i.invoice_number)}</div>}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {selected.length === 0 && <p className="text-xs text-red-700" role="alert" data-testid="reminder-none-selected">יש לבחור לפחות חשבון אחד</p>}
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">נמענים</div>
                  <div className="flex flex-wrap gap-1.5" data-testid="reminder-recipients">
                    {recipients.length === 0 && <span className="text-xs text-red-700" data-testid="reminder-no-recipients">יש להוסיף לפחות נמען אחד</span>}
                    {recipients.map((r) => (
                      <span key={r} dir="ltr" className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 ps-2.5 pe-1 text-xs" data-testid="reminder-chip">
                        {r}
                        {fresh.isNew(r) && <NewChipMark testId="reminder-chip-new" />}
                        <button type="button" aria-label={`הסר ${r}`} onClick={() => setRecipients((l) => l.filter((x) => x !== r))} className="rounded-full p-0.5 hover:bg-red-100"><X className="h-3 w-3" /></button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      dir="ltr" value={addText} placeholder="הוסף כתובת מייל" className="h-8 max-w-xs text-sm" data-testid="reminder-add-input"
                      onChange={(e) => { setAddText(e.target.value); setAddError(null) }}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); addRecipients(addText) } }}
                      onBlur={() => { if (addText.trim()) addRecipients(addText) }}
                    />
                    <Button type="button" size="sm" variant="outline" onClick={() => addRecipients(addText)}>הוסף</Button>
                  </div>
                  {addError && <p className="text-xs text-red-700" role="alert">{addError}</p>}
                  <SaveRecipientsLine savable={fresh.savable} isTicked={fresh.isTicked} onToggle={fresh.toggle} testIdPrefix="reminder" />
                </div>

                <div className="grid gap-1 rounded border bg-muted/30 p-2.5 text-xs">
                  <div><span className="text-muted-foreground">נושא: </span><span dir="auto" data-testid="reminder-subject">{selected.length ? reminderSubject(selected.map((i) => i.invoice_number)) : '—'}</span></div>
                  <div><span className="text-muted-foreground">קבצים מצורפים: </span><span dir="auto" data-testid="reminder-attachments">{attachNames.length ? attachNames.join(' · ') : 'ללא'}</span></div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">נוסח</div>
                  <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="נוסח התזכורת" data-testid="reminder-level">
                    {([1, 2] as ReminderLevel[]).map((l) => (
                      <label key={l} className="flex cursor-pointer items-center gap-1.5">
                        <input type="radio" name="reminder-level" checked={level === l} onChange={() => { setManualLevel(l); setDirty(false) }} data-testid={`reminder-level-${l}`} />
                        <span>{l === 1 ? 'נוסח 1 — עדין' : 'נוסח 2 — ישיר'}</span>
                      </label>
                    ))}
                  </div>
                  <p className="text-[11px] text-muted-foreground" data-testid="reminder-level-hint">
                    {manualLevel ? 'הנוסח נבחר ידנית' : level === 2 ? 'נבחר נוסח 2 — כבר נשלחה תזכורת על אחד החשבונות' : 'נבחר נוסח 1 — טרם נשלחה תזכורת על החשבונות שנבחרו'}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-medium text-muted-foreground">תוכן המייל</div>
                    {dirty && <button type="button" className="text-xs text-purple-700 hover:underline" onClick={() => setDirty(false)} data-testid="reminder-reset-body">אפס לנוסח המקורי</button>}
                  </div>
                  <Textarea dir="rtl" rows={14} value={body} onChange={(e) => { setBody(e.target.value); setDirty(true) }} data-testid="reminder-body" className="text-sm leading-relaxed" />
                </div>
              </>
            )}
            {error && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert" data-testid="reminder-error">{error}</div>}
          </div>
        )}

        <DialogFooter className="sm:justify-start gap-2">
          {phase !== 'done' && (
            <Button disabled={!canSend} onClick={() => void send()} data-testid="reminder-submit" className="bg-purple-600 hover:bg-purple-700 text-white">
              {phase === 'sending' ? 'שולח…' : 'שלח תזכורת'}
            </Button>
          )}
          <Button variant="outline" disabled={phase === 'sending'} onClick={() => onOpenChange(false)} data-testid="reminder-close">סגור</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
