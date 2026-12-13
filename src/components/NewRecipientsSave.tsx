// Repair 75 — the "new recipient" part of every send-to-client dialog (invoice, receipt, payment reminder):
// a "חדש" marker on a chip whose address is not on the client card, and under the recipients one checkbox per new address
// "שמור את <address> בכרטיס הלקוח" — ticked by default, Oren can untick it. Oren's own addresses get no checkbox.
// The dialog sends the ticked list; the edge function saves it only after a successful send. Rules: src/lib/clientRecipients.ts.
import { useCallback, useMemo, useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { isOnCard, savableNewRecipients, savedOnCardText } from '@/lib/clientRecipients'

// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its two components
export function useNewRecipients(recipients: string[], cardEmail: string | null | undefined, enabled: boolean) {
  // unticked addresses (lower-case); everything else that is savable is ticked
  const [unticked, setUnticked] = useState<Set<string>>(new Set())
  const savable = useMemo(() => (enabled ? savableNewRecipients(recipients, cardEmail) : []), [enabled, recipients, cardEmail])
  const isNew = useCallback((addr: string) => enabled && !isOnCard(addr, cardEmail), [enabled, cardEmail])
  const isTicked = useCallback((addr: string) => !unticked.has(addr.trim().toLowerCase()), [unticked])
  const toggle = useCallback((addr: string, on: boolean) => setUnticked((s) => {
    const n = new Set(s)
    const k = addr.trim().toLowerCase()
    if (on) n.delete(k); else n.add(k)
    return n
  }), [])
  const reset = useCallback(() => setUnticked(new Set()), [])
  /** The addresses to save, for a given final recipient list (the list may include text still in the add box). */
  const toSave = useCallback(
    (finalList: string[]) => (enabled ? savableNewRecipients(finalList, cardEmail).filter((a) => !unticked.has(a.trim().toLowerCase())) : []),
    [enabled, cardEmail, unticked],
  )
  return { savable, isNew, isTicked, toggle, reset, toSave }
}

export function NewChipMark({ testId }: { testId: string }) {
  return (
    <span dir="rtl" className="rounded-full bg-amber-100 px-1.5 text-[10px] font-medium leading-4 text-amber-900" title="הכתובת אינה שמורה בכרטיס הלקוח" data-testid={testId}>
      חדש
    </span>
  )
}

export function SaveRecipientsLine({
  savable, isTicked, onToggle, testIdPrefix,
}: {
  savable: string[]
  isTicked: (a: string) => boolean
  onToggle: (a: string, on: boolean) => void
  testIdPrefix: string
}) {
  if (savable.length === 0) return null
  return (
    <div className="space-y-1 rounded border border-amber-200 bg-amber-50/60 p-2" data-testid={`${testIdPrefix}-save-line`}>
      {savable.map((a) => (
        <label key={a.toLowerCase()} className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox checked={isTicked(a)} onCheckedChange={(v) => onToggle(a, !!v)} data-testid={`${testIdPrefix}-save-check`} data-address={a} />
          <span>שמור את <bdi dir="ltr" className="font-medium">{a}</bdi> בכרטיס הלקוח</span>
        </label>
      ))}
    </div>
  )
}

export function SavedOnCard({ saved, warning, testIdPrefix }: { saved?: string[]; warning?: string | null; testIdPrefix: string }) {
  return (
    <>
      {saved && saved.length > 0 && (
        <p className="text-emerald-800" data-testid={`${testIdPrefix}-saved`}>
          {savedOnCardText([]).trimEnd()} <bdi dir="ltr">{saved.join(', ')}</bdi>
        </p>
      )}
      {warning && <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900" role="alert" data-testid={`${testIdPrefix}-save-warning`}>{warning}</div>}
    </>
  )
}
