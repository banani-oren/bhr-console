// Repair 77 — the two COMPUTED tax rows at the top of category מסים in "הוצאות קבועות" (מע"מ · מקדמות מס הכנסה), read-only
// (lock + tooltip, no edit / duplicate / deactivate / delete), each with a breakdown dialog per payment month. The VAT row
// is followed by its own line "קיזוז מע"מ תשומות (משוער)" so the 18% gross AND the net are both visible. Every number is
// the engine's (CfResult.taxes) — never a cashflow_expenses row, never in the expense totals.
import { useState, type ReactNode } from 'react'
import { ListTree, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { CATEGORY_LABEL, cfMonthLabel, fmtAg, type CfTaxRow } from '@/lib/cashflow'
import { cardLabel } from '@/lib/financeMoney'
import { pctText, type ComputedTaxRow } from '@/lib/taxRows'
import { cn } from '@/lib/utils'

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const LOCK_TIP = 'מחושב אוטומטית מההכנסה בפועל (מנוע התזרים) — לא ניתן לערוך או למחוק. לשינוי האחוזים: "שנה אחוזים".'
const Money = ({ ag, neg, className }: { ag: number; neg?: boolean; className?: string }) => (
  <span dir="ltr" className={cn('tabular-nums whitespace-nowrap', className)}>{neg ? '−' : ''}{fmtAg(Math.abs(ag))}</span>
)
/** VAT row: the 18% gross; advance row: the advance itself */
const shown = (r: CfTaxRow) => r.gross

export function ComputedTaxTableRows({ row, today, loading, settingsLink }: {
  row: ComputedTaxRow | null
  today: string
  /** the engine result is still loading */
  loading: boolean
  /** the "שנה אחוזים" popover (CashflowSettingsPopover in link mode) */
  settingsLink: ReactNode
}) {
  const [open, setOpen] = useState(false)
  if (!row) {
    return (
      <TableRow className="bg-sky-50/40" data-testid="ex-tax-row" data-state={loading ? 'loading' : 'empty'}>
        <TableCell colSpan={11} className="py-2 text-xs text-muted-foreground">
          <Lock className="ml-1 inline size-3.5" />{loading ? 'מחשב מע״מ ומקדמות מההכנסה בפועל…' : 'לא ניתן לחשב את המיסים כרגע'}
        </TableCell>
      </TableRow>
    )
  }
  const cur = row.current
  const isVat = row.kind === 'vat'
  return (
    <>
      <TableRow className="bg-sky-50/40 hover:bg-sky-50" data-testid="ex-tax-row" data-kind={row.kind} data-current={cur ? shown(cur) : ''}>
        <TableCell className="max-w-[16rem] whitespace-normal">
          <span className="flex flex-col gap-0.5">
            <span className="inline-flex max-w-full flex-wrap items-center gap-1">
              <Lock className="size-3.5 shrink-0 text-sky-700" aria-label="נעול" />
              <span className="font-medium" title={row.label}>{row.label}</span>
              <span className="shrink-0 cursor-help rounded border border-sky-300 bg-sky-50 px-1 text-[10px] text-sky-800" title={LOCK_TIP} data-testid="ex-tax-badge">מחושב אוטומטית</span>
            </span>
            <span className="text-[11px] leading-tight text-muted-foreground" data-testid="ex-tax-months">
              {[cur, ...row.upcoming].filter((r): r is CfTaxRow => !!r).map((r, i) => (
                <span key={r.payDate}>{i > 0 && ' · '}{cfMonthLabel(r.payDate.slice(0, 7)).split(' ')[0]} <Money ag={shown(r)} /></span>
              ))}
            </span>
          </span>
        </TableCell>
        <TableCell className="text-xs">{CATEGORY_LABEL.taxes}</TableCell>
        <TableCell className="text-left whitespace-nowrap" dir="ltr">{cur ? <Money ag={shown(cur)} /> : '—'}</TableCell>
        <TableCell className="text-xs whitespace-nowrap">חודשי · מחושב</TableCell>
        <TableCell className="tabular-nums">{cur ? Number(cur.payDate.slice(8, 10)) : '—'}</TableCell>
        <TableCell className="text-xs">—</TableCell>
        <TableCell className="text-xs text-muted-foreground whitespace-normal" colSpan={2}>מההכנסה של החודש הקודם</TableCell>
        <TableCell className="text-left text-xs text-muted-foreground" title="לא נכלל בסיכומי ההוצאות — מחושב מההכנסה">לא בסיכום</TableCell>
        <TableCell className="text-xs text-muted-foreground">—</TableCell>
        <TableCell className="whitespace-nowrap">
          <span className="inline-flex items-center gap-1.5">
            <Button size="sm" variant="ghost" className="h-7 px-1.5 text-xs" onClick={() => setOpen(true)} data-testid="ex-tax-drill"><ListTree className="size-3.5" /> פירוט</Button>
            {settingsLink}
          </span>
        </TableCell>
      </TableRow>
      {isVat && (
        <TableRow className="bg-sky-50/20 hover:bg-sky-50/60" data-testid="ex-tax-offset" data-offset={cur ? cur.inputVat : ''} data-net={cur ? cur.net : ''}>
          <TableCell className="max-w-[16rem] whitespace-normal pr-8 text-xs">
            <span className="text-muted-foreground">↳ </span>קיזוז מע״מ תשומות (משוער)
            <span className="block cursor-help text-[10px] text-amber-700" title="מע״מ התשומות של הוצאות המסומנות 'כולל מע״מ'. חלק מהחשבוניות חסרות בפייפרלס — ייתכן שהקיזוז בפועל נמוך יותר.">(ייתכן שגבוה מהבפועל)</span>
            {cur && <span className="block text-[11px] text-muted-foreground">נטו לתשלום <Money ag={cur.net} neg={cur.net < 0} className="font-medium text-foreground" /></span>}
          </TableCell>
          <TableCell className="text-xs">{CATEGORY_LABEL.taxes}</TableCell>
          <TableCell className="text-left whitespace-nowrap" dir="ltr">{cur ? <Money ag={cur.inputVat} neg={cur.inputVat > 0} className="text-emerald-700" /> : '—'}</TableCell>
          <TableCell colSpan={8} />
        </TableRow>
      )}
      <TaxDrillDialog row={open ? row : null} today={today} onClose={() => setOpen(false)} />
    </>
  )
}

function TaxDrillDialog({ row, today, onClose }: { row: ComputedTaxRow | null; today: string; onClose: () => void }) {
  const isVat = row?.kind === 'vat'
  return (
    <Dialog open={!!row} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent dir="rtl" className="max-h-[90dvh] overflow-y-auto sm:max-w-6xl" data-testid="ex-tax-dialog">
        {row && (
          <>
            <DialogHeader>
              <DialogTitle>{row.label}</DialogTitle>
              <DialogDescription>
                {isVat
                  ? `${pctText(row.rateBp)}% מההכנסה בפועל לפני מע״מ של כל חודש (= ${pctText(row.rateBp)}/${100 + Number(pctText(row.rateBp))} מהגבייה כולל מע״מ), פחות קיזוז מע״מ תשומות משוער; משולם ביום המיסים של החודש שאחריו.`
                  : `${pctText(row.rateBp)}% מההכנסה בפועל לפני מע״מ של כל חודש; משולם ביום המיסים של החודש שאחריו.`}
                {' '}חודש עבר = גבייה בפועל; החודש = בפועל עד היום + צפי; חודשים הבאים = צפי.
              </DialogDescription>
            </DialogHeader>
            <div className="overflow-x-auto rounded-md border">
              <Table className="text-sm" data-testid="ex-tax-table">
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-right">חודש ההכנסה</TableHead>
                    <TableHead className="text-left">הכנסה לפני מע״מ</TableHead>
                    <TableHead className="text-right">שיעור</TableHead>
                    <TableHead className="text-left">{isVat ? 'מע״מ עסקאות' : 'מקדמות'}</TableHead>
                    {isVat && <TableHead className="text-left">קיזוז תשומות (משוער)</TableHead>}
                    {isVat && <TableHead className="text-left">נטו לתשלום</TableHead>}
                    <TableHead className="text-right">תאריך תשלום</TableHead>
                    <TableHead className="text-right">אשראי</TableHead>
                    <TableHead className="text-right">מקור</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {row.rows.length === 0 && (
                    <TableRow><TableCell colSpan={9} className="py-6 text-center text-muted-foreground">אין חישוב בטווח</TableCell></TableRow>
                  )}
                  {row.rows.map((r) => (
                    <TableRow key={r.forMonth} data-testid="ex-tax-line" data-month={r.forMonth} className={cn(r.payDate <= today && 'text-muted-foreground')}>
                      <TableCell className="whitespace-nowrap">{cfMonthLabel(r.forMonth)}</TableCell>
                      <TableCell className="text-left"><Money ag={r.before} /></TableCell>
                      <TableCell className="tabular-nums">{pctText(r.rateBp)}%</TableCell>
                      <TableCell className="text-left"><Money ag={r.gross} /></TableCell>
                      {isVat && <TableCell className="text-left"><Money ag={r.inputVat} neg={r.inputVat > 0} /></TableCell>}
                      {isVat && <TableCell className="text-left font-medium"><Money ag={r.net} neg={r.net < 0} />{r.net < 0 && <span className="mr-1 text-xs">(החזר)</span>}</TableCell>}
                      <TableCell className="tabular-nums whitespace-nowrap">{dmy(r.payDate)}{r.payDate <= today && <span className="mr-1 text-[10px]">(עבר)</span>}</TableCell>
                      <TableCell className="min-w-[9rem] text-xs whitespace-normal">
                        {r.card ? <>{cardLabel(r.card)}{r.bankDate && <> · יורד מהבנק {dmy(r.bankDate)}</>}{r.inSettlement && <> · בתוך החיוב שנקלט</>}</> : 'מהבנק'}
                      </TableCell>
                      <TableCell className="min-w-[7rem] text-xs whitespace-normal">{r.source}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
