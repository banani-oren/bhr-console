// Repair 46 — "שלח ללקוח" (admin only): e-mails the issued חשבון עסקה + the דוח חיוב ללקוח (both PDFs) from Oren's own
// Outlook (oren@banani-hr.com, Microsoft Graph, saved to Sent Items), then marks the row "נשלח ללקוח".
// The server (send-billing-email) re-validates everything and fixes the subject; this dialog only collects the
// recipients, the (editable) body and the upsell choice. Texts and rules: src/lib/billingEmail.ts (fixed by Oren).
import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  UPSELL_LABEL, UPSELL_TEXTS, buildBody, chooseVariant, defaultUpsell, dedupeEmails, emailSubject, invoiceAttachmentName,
  isValidEmail, reportAttachmentName, splitEmails, type UpsellKey,
} from '@/lib/billingEmail'
import { loadBillingReport } from '@/lib/billingReport'
import { generateBillingReportPdf } from '@/lib/billingReportPdf'
import { bytesToBase64, sendBillingEmail } from '@/lib/outlookMail'
import { ConnectOutlookButton, useMailConnection } from '@/components/OutlookConnectionSection'
import { fetchLastInvoiceSend, fetchLastUpsell } from '@/lib/emailLog'
import { AllocationAck, AllocationRefreshControls, type AllocationRefresh } from '@/components/AllocationNumber'
import { msgAllocationSaved } from '@/lib/paperlessBill'
import { MSG_NO_ALLOCATION } from '@/lib/paperlessBill'
import { NewChipMark, SaveRecipientsLine, SavedOnCard, useNewRecipients } from '@/components/NewRecipientsSave'

export type SendDialogEvent = {
  id: string
  transaction_id: string
  event_index: number
  amount: number | string
  description: string | null
  advance_applied: number | string | null
  invoice_number: string | null
}

type Loaded = {
  contact: string | null
  positionName: string
  candidateName: string
  recipients: string[]
  /** Repair 75: the card (clients.email as stored) + its id — "חדש" chips and the save request */
  clientId: string | null
  cardEmail: string | null
  siblings: { id: string; event_index: number; amount: number | string; advance_applied: number | string | null; status: string }[]
  lastSentAt: string | null
  lastUpsell: { key: UpsellKey; sentAt: string } | null
}

const dmy = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem' }).format(new Date(iso))

async function loadContext(ev: SendDialogEvent): Promise<Loaded> {
  const { data: deal, error: dErr } = await supabase.from('transactions').select('client_id, position_name, candidate_name').eq('id', ev.transaction_id).single()
  if (dErr || !deal) throw new Error('deal')
  const [{ data: client }, { data: sibs }, lastSentAt] = await Promise.all([
    deal.client_id ? supabase.from('clients').select('name, contact_name, email, paperless_client_id').eq('id', deal.client_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from('billing_events').select('id, event_index, amount, advance_applied, status').eq('transaction_id', ev.transaction_id),
    fetchLastInvoiceSend(supabase, ev.id), // Repair 50: invoice e-mails only — a payment reminder is not "נשלח כבר"
  ])
  let paperlessEmail: string | null = null
  if (client?.paperless_client_id) {
    const { data: pc } = await supabase.from('paperless_clients').select('email').eq('sid', client.paperless_client_id).maybeSingle()
    paperlessEmail = pc?.email ?? null
  }
  // Repair 50: kind='invoice' only (src/lib/emailLog.ts) — reminders never count toward the 60-day upsell rule.
  const lastUpsell: Loaded['lastUpsell'] = deal.client_id ? await fetchLastUpsell(supabase, deal.client_id) : null
  return {
    contact: client?.contact_name ?? null,
    positionName: deal.position_name ?? '',
    candidateName: deal.candidate_name ?? '',
    recipients: dedupeEmails([...splitEmails(client?.email), ...splitEmails(paperlessEmail)]),
    clientId: deal.client_id ?? null,
    cardEmail: client?.email ?? null,
    siblings: (sibs ?? []) as Loaded['siblings'],
    lastSentAt,
    lastUpsell,
  }
}

export default function SendBillingEmailDialog({
  open, onOpenChange, event, onSent, allocationMissing = false, allocationRefresh,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  event: SendDialogEvent
  onSent: () => void | Promise<unknown>
  /** Repair 58 (R2 guard): the bill has no מספר הקצאה although it is above the threshold → warning + explicit confirm. */
  allocationMissing?: boolean
  /** Repair 60: "פתח בפייפרלס" + "רענן מספר הקצאה" inside the warning (the host refetches → the gate disappears). */
  allocationRefresh?: AllocationRefresh
}) {
  const [allocSaved, setAllocSaved] = useState<string | null>(null)
  const { data: conn, isLoading: connLoading } = useMailConnection(open)
  const [ctx, setCtx] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [recipients, setRecipients] = useState<string[]>([])
  const [addText, setAddText] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [upsellOn, setUpsellOn] = useState(false)
  const [upsellKey, setUpsellKey] = useState<UpsellKey>('jobs')
  const [body, setBody] = useState('')
  const [dirty, setDirty] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'sending' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ marked: boolean; warning?: string; saved?: string[]; saveWarning?: string | null } | null>(null)
  const qc = useQueryClient()
  const [allocAck, setAllocAck] = useState(false)
  const startedFor = useRef<string | null>(null)
  const fresh = useNewRecipients(recipients, ctx?.cardEmail, !!ctx?.clientId)

  const number = event.invoice_number ?? ''
  const variant = useMemo(() => (ctx ? chooseVariant(event, ctx.siblings) : 'B'), [ctx, event])

  useEffect(() => {
    if (!open) { startedFor.current = null; return }
    if (startedFor.current === event.id) return
    startedFor.current = event.id
    setCtx(null); setLoadError(null); setPhase('idle'); setError(null); setResult(null); setDirty(false); setAddText(''); setAddError(null); fresh.reset()
    void loadContext(event).then((c) => {
      setCtx(c)
      setRecipients(c.recipients)
      const d = defaultUpsell(c.lastUpsell, Date.now())
      setUpsellOn(d.checked); setUpsellKey(d.key)
    }).catch(() => setLoadError('לא ניתן לטעון את פרטי הלקוח — נסה שוב'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event.id])

  // The body follows the variant / upsell choices until Oren edits it by hand.
  const generated = useMemo(
    () => (ctx ? buildBody({ variant, contact: ctx.contact, invoiceNumber: number, positionName: ctx.positionName, candidateName: ctx.candidateName, upsell: upsellOn ? upsellKey : null }) : ''),
    [ctx, variant, number, upsellOn, upsellKey],
  )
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

  const connected = !!conn?.connected && !conn.last_error
  const canSend = phase === 'idle' && !!ctx && connected && recipients.length > 0 && body.trim().length > 0 && (!allocationMissing || allocAck)

  const send = async () => {
    let list = recipients
    if (addText.trim()) {
      if (!addRecipients(addText)) return
      list = dedupeEmails([...recipients, ...splitEmails(addText)])
    }
    setPhase('sending'); setError(null)
    try {
      const data = await loadBillingReport([{ id: event.id, transaction_id: event.transaction_id, event_index: event.event_index, amount: event.amount, description: event.description, invoice_number: event.invoice_number, advance_applied: event.advance_applied }])
      const pdf = await generateBillingReportPdf(data)
      const save = fresh.toSave(list)
      const r = await sendBillingEmail({
        event_id: event.id, to: list, body, upsell_key: upsellOn ? upsellKey : null, report_pdf_b64: bytesToBase64(pdf),
        ...(save.length > 0 ? { save_to_client: save, save_client_id: ctx?.clientId ?? null } : {}),
      })
      if (!r.ok) { setError(r.error); setPhase('idle'); return }
      setResult({ marked: r.data.marked, warning: r.data.warning, saved: r.data.saved_to_client, saveWarning: r.data.save_warning })
      setPhase('done')
      if (r.data.saved_to_client?.length) await qc.invalidateQueries({ queryKey: ['clients'] })
      await onSent()
    } catch {
      setError('לא ניתן להכין את דוח החיוב כרגע — לא נשלח מייל. נסה שוב')
      setPhase('idle')
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && phase === 'sending') return; onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-2xl sm:max-w-2xl max-h-[92vh] overflow-y-auto" data-testid="send-dialog">
        <DialogHeader>
          <DialogTitle>שליחה ללקוח — חשבון עסקה {number}</DialogTitle>
          <DialogDescription>המייל יישלח מתיבת הדואר של oren@banani-hr.com וישמר ב"פריטים שנשלחו"</DialogDescription>
        </DialogHeader>

        {phase === 'done' && result ? (
          <div className="space-y-2 text-sm" data-testid="send-done">
            <div className="rounded border border-emerald-200 bg-emerald-50 p-3 font-medium text-emerald-900">נשלח</div>
            {result.marked ? <p>השורה סומנה "נשלח ללקוח".</p> : null}
            {result.warning && <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900" role="alert">{result.warning}</div>}
            <SavedOnCard saved={result.saved} warning={result.saveWarning} testIdPrefix="send" />
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            {connLoading && <p className="text-muted-foreground">בודק חיבור לאאוטלוק…</p>}
            {!connLoading && !connected && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900" data-testid="send-not-connected">
                <span>{conn?.connected && conn.last_error ? 'החיבור לאאוטלוק פג — יש לחבר מחדש' : 'אאוטלוק לא מחובר'}</span>
                <ConnectOutlookButton reconnect={!!conn?.connected} />
              </div>
            )}
            {ctx?.lastSentAt && (
              <div className="rounded border border-blue-200 bg-blue-50 p-2.5 text-blue-900" data-testid="send-already-sent">נשלח כבר ב־{dmy(ctx.lastSentAt)}</div>
            )}
            {loadError && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert">{loadError}</div>}
            {!ctx && !loadError && <p className="text-muted-foreground" data-testid="send-loading">טוען…</p>}

            {ctx && (
              <>
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">נמענים</div>
                  <div className="flex flex-wrap gap-1.5" data-testid="send-recipients">
                    {recipients.length === 0 && <span className="text-xs text-red-700" data-testid="send-no-recipients">יש להוסיף לפחות נמען אחד</span>}
                    {recipients.map((r) => (
                      <span key={r} dir="ltr" className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 ps-2.5 pe-1 text-xs" data-testid="send-chip">
                        {r}
                        {fresh.isNew(r) && <NewChipMark testId="send-chip-new" />}
                        <button type="button" aria-label={`הסר ${r}`} onClick={() => setRecipients((l) => l.filter((x) => x !== r))} className="rounded-full p-0.5 hover:bg-red-100" data-testid="send-chip-remove"><X className="h-3 w-3" /></button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      dir="ltr" value={addText} placeholder="הוסף כתובת מייל" className="h-8 max-w-xs text-sm" data-testid="send-add-input"
                      onChange={(e) => { setAddText(e.target.value); setAddError(null) }}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); addRecipients(addText) } }}
                      onBlur={() => { if (addText.trim()) addRecipients(addText) }}
                    />
                    <Button type="button" size="sm" variant="outline" onClick={() => addRecipients(addText)} data-testid="send-add-btn">הוסף</Button>
                  </div>
                  {addError && <p className="text-xs text-red-700" role="alert" data-testid="send-add-error">{addError}</p>}
                  <SaveRecipientsLine savable={fresh.savable} isTicked={fresh.isTicked} onToggle={fresh.toggle} testIdPrefix="send" />
                </div>

                <div className="grid gap-1 rounded border bg-muted/30 p-2.5 text-xs">
                  <div><span className="text-muted-foreground">נושא: </span><span data-testid="send-subject" dir="auto">{emailSubject(number)}</span></div>
                  <div><span className="text-muted-foreground">קבצים מצורפים: </span><span dir="auto" data-testid="send-attachments">{invoiceAttachmentName(number)} · {reportAttachmentName(number)}</span></div>
                </div>

                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox checked={upsellOn} onCheckedChange={(v) => setUpsellOn(!!v)} data-testid="send-upsell-check" />
                    <span className="font-medium">הוסף הצעה</span>
                  </label>
                  {upsellOn && (
                    <div className="space-y-1.5 ps-6" data-testid="send-upsell-options">
                      {(['jobs', 'training'] as UpsellKey[]).map((k) => (
                        <label key={k} className="flex cursor-pointer items-start gap-2">
                          <input type="radio" name="upsell" checked={upsellKey === k} onChange={() => setUpsellKey(k)} className="mt-1" data-testid={`send-upsell-${k}`} />
                          <span><b>{UPSELL_LABEL[k]}</b><span className="block text-xs text-muted-foreground">{UPSELL_TEXTS[k]}</span></span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-medium text-muted-foreground">תוכן המייל</div>
                    {dirty && <button type="button" className="text-xs text-purple-700 hover:underline" onClick={() => setDirty(false)} data-testid="send-reset-body">אפס לנוסח המקורי</button>}
                  </div>
                  <Textarea dir="rtl" rows={14} value={body} onChange={(e) => { setBody(e.target.value); setDirty(true) }} data-testid="send-body" className="text-sm leading-relaxed" />
                </div>
              </>
            )}
            {allocationMissing && (
              <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2.5" data-testid="send-allocation-missing">
                <p className="font-medium text-amber-900">{MSG_NO_ALLOCATION}</p>
                {allocationRefresh && (
                  <AllocationRefreshControls testId="send-allocation-controls" refresh={{ ...allocationRefresh, onRefreshed: async (d) => { if (d.tax_confirm) setAllocSaved(msgAllocationSaved(d.tax_confirm)); await allocationRefresh.onRefreshed?.(d) } }} />
                )}
                <AllocationAck checked={allocAck} onChange={setAllocAck} testId="send-allocation-ack" />
              </div>
            )}
            {!allocationMissing && allocSaved && <p className="text-xs text-emerald-700" data-testid="send-allocation-saved">{allocSaved}</p>}
            {error && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert" data-testid="send-error">{error}</div>}
          </div>
        )}

        <DialogFooter className="sm:justify-start gap-2">
          {phase !== 'done' && (
            <Button disabled={!canSend} onClick={() => void send()} data-testid="send-submit" className="bg-purple-600 hover:bg-purple-700 text-white">
              {phase === 'sending' ? 'שולח…' : 'שלח'}
            </Button>
          )}
          <Button variant="outline" disabled={phase === 'sending'} onClick={() => onOpenChange(false)} data-testid="send-close">סגור</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
