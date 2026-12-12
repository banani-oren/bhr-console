// Repair 73 — the chip of a forward's Paperless result (row line in התאמת הוצאות + the forwards log in InvoiceMailPanel).
import type { ForwardResult, InvoiceForward } from '@/lib/invoiceMailData'
import { RESULT_LABEL } from '@/lib/paperlessFeedback'
import { stampJerusalem } from '@/lib/invoiceMail'

const RESULT_CHIP: Record<ForwardResult, string> = {
  pending: 'bg-sky-100 text-sky-900',
  ingested: 'bg-green-100 text-green-900',
  duplicate: 'bg-violet-100 text-violet-900',
  no_document: 'bg-amber-100 text-amber-900',
  unknown: 'bg-slate-100 text-slate-800',
}
export default function ResultChip({ f, className }: { f: InvoiceForward; className?: string }) {
  const r = (f.result ?? 'pending') as ForwardResult
  return (
    <span className={`inline-block rounded px-1.5 text-[11px] ${RESULT_CHIP[r]} ${className ?? ''}`} title={f.result_at ? `תשובת פייפרלס ${stampJerusalem(new Date(f.result_at))}` : undefined} data-testid="im-result-chip" data-result={r}>
      {RESULT_LABEL[r]}
    </span>
  )
}
