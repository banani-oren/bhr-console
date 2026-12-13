// Repair 56 — "שלח ללקוח" after a חשבונית מס/קבלה (admin only): the thank-you e-mail from Oren's own Outlook with ONE attachment
// (the stored receipt PDF). Same pattern as SendBillingEmailDialog (Repair 46): recipient chips, editable body + "אפס לנוסח המקורי",
// the 60-day upsell rule (now over invoice + receipt e-mails). The server (send-billing-email, kind 'receipt') builds the subject
// and the attachment name and re-validates everything; it never touches invoice_sent. Texts: src/lib/receiptEmail.ts.
import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { UPSELL_LABEL, UPSELL_TEXTS, defaultUpsell, dedupeEmails, isValidEmail, splitEmails, type UpsellKey } from '@/lib/billingEmail'
import { buildReceiptBody, receiptAttachmentName, receiptLine, receiptLineKind, receiptSubject } from '@/lib/receiptEmail'
import { sendReceiptEmail } from '@/lib/paperlessReceiptClient'
import { ConnectOutlookButton, useMailConnection } from '@/components/OutlookConnectionSection'
import { fetchLastReceiptSend, fetchLastUpsell, jerusalemDmy } from '@/lib/emailLog'
import { AllocationAck, AllocationRefreshControls, type AllocationRefresh } from '@/components/AllocationNumber'
import { msgAllocationSaved } from '@/lib/paperlessBill'
import { MSG_NO_ALLOCATION } from '@/lib/paperlessBill'
import { NewChipMark, SaveRecipientsLine, SavedOnCard, useNewRecipients } from '@/components/NewRecipientsSave'

export type ReceiptSendEvent = { id: string; transaction_id: string; event_index: number; advance_applied: number | string | null; receipt_number: string | null }

type Loaded = {
  line: string | null
  recipients: string[]
  /** Repair 75 */
  clientId: string | null
  cardEmail: string | null
  lastSentAt: string | null
  lastUpsell: { key: UpsellKey; sentAt: string } | null
}

async function loadContext(ev: ReceiptSendEvent): Promise<Loaded> {
  const { data: deal, error: dErr } = await supabase
    .from('transactions')
    .select('client_id, position_name, candidate_name, service_type, service_type_id, period_start, period_end, custom_fields')
    .eq('id', ev.transaction_id).single()
  if (dErr || !deal) throw new Error('deal')
  const [{ data: client }, { data: sibs }, lastSentAt, st] = await Promise.all([
    deal.client_id ? supabase.from('clients').select('email, paperless_client_id').eq('id', deal.client_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from('billing_events').select('event_index, advance_applied, status').eq('transaction_id', ev.transaction_id),
    fetchLastReceiptSend(supabase, ev.id),
    deal.service_type_id ? supabase.from('service_types').select('name').eq('id', deal.service_type_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  let paperlessEmail: string | null = null
  if (client?.paperless_client_id) {
    const { data: pc } = await supabase.from('paperless_clients').select('email').eq('sid', client.paperless_client_id).maybeSingle()
    paperlessEmail = pc?.email ?? null
  }
  const serviceName = (st as { name?: string } | null)?.name ?? deal.service_type ?? null
  const kind = receiptLineKind(serviceName, ev, (sibs ?? []) as { event_index: number; advance_applied: number | null; status: string }[])
  const cf = (deal.custom_fields ?? {}) as Record<string, unknown>
  const line = receiptLine({
    kind, positionName: deal.position_name, candidateName: deal.candidate_name,
    monthIso: deal.period_end ?? deal.period_start, trainingName: typeof cf.workshop_name === 'string' ? cf.workshop_name : null,
  })
  return {
    line,
    recipients: dedupeEmails([...splitEmails(client?.email), ...splitEmails(paperlessEmail)]),
    clientId: deal.client_id ?? null,
    cardEmail: client?.email ?? null,
    lastSentAt,
    lastUpsell: deal.client_id ? await fetchLastUpsell(supabase, deal.client_id) : null,
  }
}

export default function SendReceiptEmailDialog({
  open, onOpenChange, event, onSent, allocationMissing = false, allocationRefresh,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  event: ReceiptSendEvent
  onSent: () => void | Promise<unknown>
  /** Repair 58 (R2 guard): the receipt has no מספר הקצאה although it is above the threshold → warning + explicit confirm. */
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
  const [allocAck, setAllocAck] = useState(false)
  const [saved, setSaved] = useState<{ saved?: string[]; warning?: string | null } | null>(null)
  const startedFor = useRef<string | null>(null)
  const qc = useQueryClient()
  const fresh = useNewRecipients(recipients, ctx?.cardEmail, !!ctx?.clientId)
  const number = event.receipt_number ?? ''

  useEffect(() => {
    if (!open) { startedFor.current = null; return }
    if (startedFor.current === event.id) return
    startedFor.current = event.id
    setCtx(null); setLoadError(null); setPhase('idle'); setError(null); setDirty(false); setAddText(''); setAddError(null); setSaved(null); fresh.reset()
    void loadContext(event).then((c) => {
      setCtx(c)
      setRecipients(c.recipients)
      const d = defaultUpsell(c.lastUpsell, Date.now())
      setUpsellOn(d.checked); setUpsellKey(d.key)
    }).catch(() => setLoadError('לא ניתן לטעון את פרטי הלקוח — נסה שוב'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event.id])

  const generated = useMemo(
    () => (ctx ? buildReceiptBody({ receiptNumber: number, line: ctx.line, upsell: upsellOn ? upsellKey : null }) : ''),
    [ctx, number, upsellOn, upsellKey],
  )
  useEffect(() => { if (!dirty) setBody(generated) }, [generated, dirty])

  const addRecipients = (raw: string) => {
    const parts = raw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
    if (parts.length === 0) return true
    if (parts.find((p) => !isValidEmail(p))) { setAddError('כתובת מייל לא תקינה'); return false }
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
    const save = fresh.toSave(list)
    const r = await sendReceiptEmail({
      event_id: event.id, to: list, body, upsell_key: upsellOn ? upsellKey : null,
      ...(save.length > 0 ? { save_to_client: save, save_client_id: ctx?.clientId ?? null } : {}),
    })
    if (!r.ok) { setError(r.error); setPhase('idle'); return }
    setSaved({ saved: r.data.saved_to_client, warning: r.data.save_warning })
    setPhase('done')
    if (r.data.saved_to_client?.length) await qc.invalidateQueries({ queryKey: ['clients'] })
    await onSent()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && phase === 'sending') return; onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-2xl sm:max-w-2xl max-h-[92vh] overflow-y-auto" data-testid="receipt-send-dialog">
        <DialogHeader>
          <DialogTitle>שליחה ללקוח — חשבונית מס/קבלה {number}</DialogTitle>
          <DialogDescription>המייל יישלח מתיבת הדואר של oren@banani-hr.com וישמר ב"פריטים שנשלחו"</DialogDescription>
        </DialogHeader>

        {phase === 'done' ? (
          <div className="space-y-2 text-sm" data-testid="receipt-send-done">
            <div className="rounded border border-emerald-200 bg-emerald-50 p-3 font-medium text-emerald-900">נשלח</div>
            <SavedOnCard saved={saved?.saved} warning={saved?.warning} testIdPrefix="receipt-send" />
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            {connLoading && <p className="text-muted-foreground">בודק חיבור לאאוטלוק…</p>}
            {!connLoading && !connected && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900" data-testid="receipt-send-not-connected">
                <span>{conn?.connected && conn.last_error ? 'החיבור לאאוטלוק פג — יש לחבר מחדש' : 'אאוטלוק לא מחובר'}</span>
                <ConnectOutlookButton reconnect={!!conn?.connected} />
              </div>
            )}
            {ctx?.lastSentAt && (
              <div className="rounded border border-blue-200 bg-blue-50 p-2.5 text-blue-900" data-testid="receipt-send-already-sent">נשלח כבר ב־{jerusalemDmy(ctx.lastSentAt)}</div>
            )}
            {loadError && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert">{loadError}</div>}
            {!ctx && !loadError && <p className="text-muted-foreground" data-testid="receipt-send-loading">טוען…</p>}

            {ctx && (
              <>
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">נמענים</div>
                  <div className="flex flex-wrap gap-1.5" data-testid="receipt-send-recipients">
                    {recipients.length === 0 && <span className="text-xs text-red-700" data-testid="receipt-send-no-recipients">יש להוסיף לפחות נמען אחד</span>}
                    {recipients.map((r) => (
                      <span key={r} dir="ltr" className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 ps-2.5 pe-1 text-xs" data-testid="receipt-send-chip">
                        {r}
                        {fresh.isNew(r) && <NewChipMark testId="receipt-send-chip-new" />}
                        <button type="button" aria-label={`הסר ${r}`} onClick={() => setRecipients((l) => l.filter((x) => x !== r))} className="rounded-full p-0.5 hover:bg-red-100"><X className="h-3 w-3" /></button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <Input dir="ltr" value={addText} placeholder="הוסף כתובת מייל" className="h-8 max-w-xs text-sm" data-testid="receipt-send-add-input"
                      onChange={(e) => { setAddText(e.target.value); setAddError(null) }}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); addRecipients(addText) } }}
                      onBlur={() => { if (addText.trim()) addRecipients(addText) }} />
                    <Button type="button" size="sm" variant="outline" onClick={() => addRecipients(addText)}>הוסף</Button>
                  </div>
                  {addError && <p className="text-xs text-red-700" role="alert">{addError}</p>}
                  <SaveRecipientsLine savable={fresh.savable} isTicked={fresh.isTicked} onToggle={fresh.toggle} testIdPrefix="receipt-send" />
                </div>

                <div className="grid gap-1 rounded border bg-muted/30 p-2.5 text-xs">
                  <div><span className="text-muted-foreground">נושא: </span><span data-testid="receipt-send-subject" dir="auto">{receiptSubject(number)}</span></div>
                  <div><span className="text-muted-foreground">קובץ מצורף: </span><span dir="auto" data-testid="receipt-send-attachments">{receiptAttachmentName(number)}</span></div>
                </div>

                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox checked={upsellOn} onCheckedChange={(v) => setUpsellOn(!!v)} data-testid="receipt-send-upsell-check" />
                    <span className="font-medium">הוסף הצעה</span>
                  </label>
                  {upsellOn && (
                    <div className="space-y-1.5 ps-6" data-testid="receipt-send-upsell-options">
                      {(['jobs', 'training'] as UpsellKey[]).map((k) => (
                        <label key={k} className="flex cursor-pointer items-start gap-2">
                          <input type="radio" name="receipt-upsell" checked={upsellKey === k} onChange={() => setUpsellKey(k)} className="mt-1" data-testid={`receipt-send-upsell-${k}`} />
                          <span><b>{UPSELL_LABEL[k]}</b><span className="block text-xs text-muted-foreground">{UPSELL_TEXTS[k]}</span></span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-medium text-muted-foreground">תוכן המייל</div>
                    {dirty && <button type="button" className="text-xs text-purple-700 hover:underline" onClick={() => setDirty(false)} data-testid="receipt-send-reset-body">אפס לנוסח המקורי</button>}
                  </div>
                  <Textarea dir="rtl" rows={12} value={body} onChange={(e) => { setBody(e.target.value); setDirty(true) }} data-testid="receipt-send-body" className="text-sm leading-relaxed" />
                </div>
              </>
            )}
            {allocationMissing && (
              <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2.5" data-testid="receipt-send-allocation-missing">
                <p className="font-medium text-amber-900">{MSG_NO_ALLOCATION}</p>
                {allocationRefresh && (
                  <AllocationRefreshControls testId="receipt-send-allocation-controls" refresh={{ ...allocationRefresh, onRefreshed: async (d) => { if (d.tax_confirm) setAllocSaved(msgAllocationSaved(d.tax_confirm)); await allocationRefresh.onRefreshed?.(d) } }} />
                )}
                <AllocationAck checked={allocAck} onChange={setAllocAck} testId="receipt-send-allocation-ack" />
              </div>
            )}
            {!allocationMissing && allocSaved && <p className="text-xs text-emerald-700" data-testid="receipt-send-allocation-saved">{allocSaved}</p>}
            {error && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert" data-testid="receipt-send-error">{error}</div>}
          </div>
        )}

        <DialogFooter className="sm:justify-start gap-2">
          {phase !== 'done' && (
            <Button disabled={!canSend} onClick={() => void send()} data-testid="receipt-send-submit" className="bg-purple-600 hover:bg-purple-700 text-white">
              {phase === 'sending' ? 'שולח…' : 'שלח'}
            </Button>
          )}
          <Button variant="outline" disabled={phase === 'sending'} onClick={() => onOpenChange(false)} data-testid="receipt-send-close">סגור</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
