// Repair 58 — מספר הקצאה (Israel Invoices allocation number) of a Paperless document.
// AllocationLine: "מספר הקצאה: N" / "לא נדרש" (≤ ₪5,000 before VAT) / the amber R2 warning (above the threshold, none).
// AllocationAck: the explicit confirm checkbox that unlocks "שלח ללקוח" when the warning is shown.
// The rule itself (threshold, empty value) is `allocationMissing` in lib/paperlessBill.ts — shared with the edge functions.
import { Checkbox } from '@/components/ui/checkbox'
import { ALLOCATION_LABEL, MSG_NO_ALLOCATION, allocationMissing, cleanTaxConfirm } from '@/lib/paperlessBill'

export function AllocationLine({ value, amountAgorot, testId = 'allocation-line' }: { value: string | null | undefined; amountAgorot: number; testId?: string }) {
  const v = cleanTaxConfirm(value)
  if (v) {
    return (
      <p className="text-sm" data-testid={testId}>
        <span className="text-muted-foreground">{ALLOCATION_LABEL}: </span>
        <span dir="ltr" className="font-mono tabular-nums select-all" data-testid={testId + '-value'}>{v}</span>
      </p>
    )
  }
  if (allocationMissing(amountAgorot, v)) {
    return (
      <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-sm font-medium text-amber-900" role="alert" data-testid={testId + '-missing'}>
        {MSG_NO_ALLOCATION}
      </div>
    )
  }
  return (
    <p className="text-sm text-muted-foreground" data-testid={testId + '-not-required'}>
      {ALLOCATION_LABEL}: לא נדרש (סכום עד ₪5,000 לפני מע"מ)
    </p>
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
