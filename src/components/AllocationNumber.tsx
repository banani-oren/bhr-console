// Repair 58 — מספר הקצאה (Israel Invoices allocation number) of a Paperless document.
// AllocationLine: "מספר הקצאה: N" / "לא נדרש" (≤ ₪5,000 before VAT) / the amber R2 warning (above the threshold, none).
// AllocationAck: the explicit confirm checkbox that unlocks "שלח ללקוח" when the warning is shown.
// The rule itself (threshold, empty value) is `allocationMissing` in lib/paperlessBill.ts — shared with the edge functions.
// Repair 60: a document issued THROUGH THE API gets no allocation number; the warning now says how to request it in Paperless,
// links to the document page ("פתח בפייפרלס") and offers "רענן מספר הקצאה" (admin only — ONE documents.search per click).
import { useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  ALLOCATION_LABEL, MSG_NO_ALLOCATION, REFRESH_ALLOCATION_LABEL, allocationMissing, cleanTaxConfirm, msgAllocationSaved, paperlessDocumentUrl,
} from '@/lib/paperlessBill'
import { callPaperlessInvoice } from '@/lib/paperlessInvoice'
import { callPaperlessReceipt } from '@/lib/paperlessReceiptClient'
import { cn } from '@/lib/utils'

export type AllocationKind = 'bill' | 'receipt'
export type RefreshAllocationData = { tax_confirm: string | null; allocation_missing: boolean; pdf_path: string | null; pdf_replaced: boolean; pdf_message?: string | null; message?: string; already?: boolean }
export type RefreshOutcome = { tone: 'ok' | 'warn' | 'error'; text: string; data?: RefreshAllocationData }

/** ONE click → ONE edge call → at most ONE Paperless documents.search. Never throws. */
export async function refreshAllocation(kind: AllocationKind, eventId: string): Promise<RefreshOutcome> {
  const body = { action: 'refresh_allocation' as const, event_id: eventId }
  const r = kind === 'bill' ? await callPaperlessInvoice<RefreshAllocationData>(body) : await callPaperlessReceipt<RefreshAllocationData>(body)
  if (!r.ok) return { tone: 'error', text: r.error }
  const tax = cleanTaxConfirm(r.data.tax_confirm)
  if (!tax) return { tone: 'warn', text: r.data.message ?? 'פייפרלס עדיין לא החזיר מספר הקצאה — נסה שוב בעוד כמה דקות', data: r.data }
  return { tone: 'ok', text: msgAllocationSaved(tax) + (r.data.pdf_message ? ` · ${r.data.pdf_message}` : ''), data: r.data }
}

const toneCls = { ok: 'text-emerald-700', warn: 'text-amber-800', error: 'text-red-700' } as const

export type AllocationRefresh = {
  kind: AllocationKind
  eventId: string
  /** Paperless sDocumentID of THIS document (bill or receipt) — builds "פתח בפייפרלס". */
  documentId: string | null | undefined
  /** Called after a successful refresh (the host refetches / updates its own copy of the value). */
  onRefreshed?: (data: RefreshAllocationData) => void | Promise<unknown>
}

export function AllocationLine({ value, amountAgorot, testId = 'allocation-line', refresh }: {
  value: string | null | undefined; amountAgorot: number; testId?: string; refresh?: AllocationRefresh
}) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<RefreshOutcome | null>(null)
  const v = cleanTaxConfirm(value)
  if (v) {
    return (
      <div className="space-y-0.5">
        <p className="text-sm" data-testid={testId}>
          <span className="text-muted-foreground">{ALLOCATION_LABEL}: </span>
          <span dir="ltr" className="font-mono tabular-nums select-all" data-testid={testId + '-value'}>{v}</span>
        </p>
        {msg && <p className={cn('text-xs', toneCls[msg.tone])} data-testid={testId + '-refresh-msg'}>{msg.text}</p>}
      </div>
    )
  }
  if (allocationMissing(amountAgorot, v)) {
    const url = paperlessDocumentUrl(refresh?.documentId)
    const run = async () => {
      if (!refresh) return
      setBusy(true); setMsg(null)
      const out = await refreshAllocation(refresh.kind, refresh.eventId)
      setMsg(out)
      if (out.tone === 'ok' && out.data) await refresh.onRefreshed?.(out.data)
      setBusy(false)
    }
    return (
      <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900 space-y-2" role="alert" data-testid={testId + '-missing'}>
        <p className="font-medium">{MSG_NO_ALLOCATION}</p>
        {refresh && (
          <div className="flex flex-wrap items-center gap-2">
            {url && (
              <a href={url} target="_blank" rel="noopener noreferrer" data-testid={testId + '-open'}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-400 bg-white px-2 text-xs text-amber-900 hover:bg-amber-100">
                <ExternalLink className="h-3.5 w-3.5" />פתח בפייפרלס
              </a>
            )}
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run()} data-testid={testId + '-refresh'}
              className="h-7 gap-1 border-amber-400 bg-white px-2 text-xs text-amber-900 hover:bg-amber-100">
              <RefreshCw className={cn('h-3.5 w-3.5', busy && 'animate-spin')} />{busy ? 'בודק בפייפרלס…' : REFRESH_ALLOCATION_LABEL}
            </Button>
          </div>
        )}
        {msg && <p className={cn('text-xs', toneCls[msg.tone])} data-testid={testId + '-refresh-msg'}>{msg.text}</p>}
      </div>
    )
  }
  return (
    <p className="text-sm text-muted-foreground" data-testid={testId + '-not-required'}>
      {ALLOCATION_LABEL}: לא נדרש (סכום עד ₪5,000 לפני מע"מ)
    </p>
  )
}

/**
 * Repair 60 — the compact דוחות חיוב row action: shown only while a console-issued document above the threshold has no value.
 * "פתח בפייפרלס" (icon link, new tab) + "רענן מספר הקצאה" (short label "הקצאה"). After success the row refetches; the
 * success line stays until the component unmounts.
 */
export function AllocationRowAction({ kind, eventId, documentId, missing, onRefreshed, testId }: {
  kind: AllocationKind; eventId: string; documentId: string | null | undefined; missing: boolean
  onRefreshed: () => void | Promise<unknown>; testId: string
}) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<RefreshOutcome | null>(null)
  if (!missing && !msg) return null
  const url = paperlessDocumentUrl(documentId)
  const run = async () => {
    setBusy(true); setMsg(null)
    const out = await refreshAllocation(kind, eventId)
    setMsg(out)
    if (out.tone === 'ok') await onRefreshed()
    setBusy(false)
  }
  const btn = 'h-6 gap-1 px-1.5 text-[11px]'
  return (
    <div className="mt-1" data-testid={testId}>
      {missing && (
        <div className="flex flex-wrap items-center gap-1">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run()}
            title={`${REFRESH_ALLOCATION_LABEL} — ${MSG_NO_ALLOCATION}`} aria-label={REFRESH_ALLOCATION_LABEL} data-testid={testId + '-refresh'}
            className={cn(btn, 'border-amber-400 text-amber-800 hover:bg-amber-50')}>
            <RefreshCw className={cn('h-3 w-3', busy && 'animate-spin')} />{busy ? '…' : 'הקצאה'}
          </Button>
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer" title="פתח בפייפרלס" aria-label="פתח בפייפרלס" data-testid={testId + '-open'}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-amber-800 hover:bg-amber-50">
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      )}
      {msg && <div className={cn('mt-0.5 max-w-[5.5rem] whitespace-normal break-words text-[10px] leading-tight', toneCls[msg.tone])} data-testid={testId + '-msg'}>{msg.text}</div>}
    </div>
  )
}

/** Repair 60 — "פתח בפייפרלס" + "רענן מספר הקצאה" for a block that already shows the warning text (the send dialogs). */
export function AllocationRefreshControls({ refresh, testId }: { refresh: AllocationRefresh; testId: string }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<RefreshOutcome | null>(null)
  const url = paperlessDocumentUrl(refresh.documentId)
  const run = async () => {
    setBusy(true); setMsg(null)
    const out = await refreshAllocation(refresh.kind, refresh.eventId)
    setMsg(out)
    if (out.tone === 'ok' && out.data) await refresh.onRefreshed?.(out.data)
    setBusy(false)
  }
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-2">
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" data-testid={testId + '-open'}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-400 bg-white px-2 text-xs text-amber-900 hover:bg-amber-100">
            <ExternalLink className="h-3.5 w-3.5" />פתח בפייפרלס
          </a>
        )}
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run()} data-testid={testId + '-refresh'}
          className="h-7 gap-1 border-amber-400 bg-white px-2 text-xs text-amber-900 hover:bg-amber-100">
          <RefreshCw className={cn('h-3.5 w-3.5', busy && 'animate-spin')} />{busy ? 'בודק בפייפרלס…' : REFRESH_ALLOCATION_LABEL}
        </Button>
      </div>
      {msg && <p className={cn('text-xs', toneCls[msg.tone])} data-testid={testId + '-msg'}>{msg.text}</p>}
    </div>
  )
}

export function AllocationAck({ checked, onChange, testId = 'allocation-ack' }: { checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <label className="flex items-center gap-2 text-sm text-amber-900" data-testid={testId}>
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(!!v)} data-testid={testId + '-check'} />
      בדקתי בפייפרלס — לשלוח ללקוח ללא מספר הקצאה
    </label>
  )
}
