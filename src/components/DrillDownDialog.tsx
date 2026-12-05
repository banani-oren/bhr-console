// Repair 49 — ONE reusable drill-down for the admin dashboard's "תמונת מצב": the list behind a number.
// RTL dialog, sortable columns, totals row, optional grouping by client (amount · count · oldest days late),
// client name → /clients, "פתח עסקה" → the deal opens in place (TransactionDialog, owned by the host).
// Amounts are integer agorot; shekels appear only at render (fromAgorot / Intl).
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { SortableHead, compareBySort, toggleSortKey, type SortState } from '@/components/SortableHead'
import { fromAgorot } from '@/lib/finance'
import { cn } from '@/lib/utils'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const ILS2 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 2 })
/** Whole shekels when round, agorot otherwise — so a total never hides a fraction. */
export const money = (agorot: number) => (agorot % 100 === 0 ? ILS : ILS2).format(fromAgorot(agorot))
export const dmy = (iso: string | null | undefined) =>
  iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—'

export type DrillItem = {
  id: string
  dealId: string | null
  clientId: string | null
  client: string
  desc?: string | null
  invoice?: string | null
  due?: string | null
  /** days past due (late lists) */
  late?: number | null
  planned?: string | null
  paid?: string | null
  /** a free date column (close date, fall date…) */
  date?: string | null
  /** agorot */
  amount: number
  /** agorot — second money column (e.g. "בוטל" in the fallen list, rate in hours) */
  amount2?: number | null
  /** free text column (hours …) */
  text?: string | null
  /** per-row action cell (the shared "הפק" component) */
  action?: ReactNode
}

export type DrillColumnKey = 'client' | 'desc' | 'invoice' | 'due' | 'late' | 'planned' | 'paid' | 'date' | 'text' | 'amount' | 'amount2' | 'action'
export type DrillColumn = { key: DrillColumnKey; label: string }

export type DrillSpec = {
  /** stable id — the host re-renders the spec from live data, the dialog only keys state on it */
  id: string
  title: string
  subtitle?: string
  columns: DrillColumn[]
  items: DrillItem[]
  groupByClient?: boolean
  link?: { label: string; to: string }
  /** label of the totals row (default "סה״כ") */
  totalLabel?: string
}

const NUMERIC: DrillColumnKey[] = ['late', 'amount', 'amount2']

function cellValue(i: DrillItem, key: string): unknown {
  switch (key) {
    case 'client': return i.client
    case 'desc': return i.desc
    case 'invoice': return i.invoice
    case 'due': return i.due
    case 'late': return i.late
    case 'planned': return i.planned
    case 'paid': return i.paid
    case 'date': return i.date
    case 'text': return i.text
    case 'amount': return i.amount
    case 'amount2': return i.amount2
    default: return null
  }
}

type Group = { key: string; client: string; clientId: string | null; items: DrillItem[]; amount: number; amount2: number; count: number; oldest: number | null }

export default function DrillDownDialog({
  spec, loading = false, error = null, onClose, onOpenDeal,
}: {
  spec: DrillSpec | null
  loading?: boolean
  error?: string | null
  onClose: () => void
  /** Opens the deal in place. The host closes this dialog first and reopens it when the deal closes. */
  onOpenDeal: (dealId: string) => void
}) {
  const [sort, setSort] = useState<SortState>({ key: 'amount', dir: 'desc' })
  const [lastSpecId, setLastSpecId] = useState<string | null>(null)
  if (spec && spec.id !== lastSpecId) {
    setLastSpecId(spec.id)
    const first = spec.groupByClient ? 'amount' : spec.columns.find((c) => c.key === 'late') ? 'late' : spec.columns.find((c) => c.key === 'due') ? 'due' : 'amount'
    setSort({ key: first, dir: first === 'due' ? 'asc' : 'desc' })
  }

  const items = spec?.items ?? []
  const hasA2 = !!spec?.columns.some((c) => c.key === 'amount2')
  const totalAmount = useMemo(() => items.reduce((s, i) => s + i.amount, 0), [items])
  const totalAmount2 = useMemo(() => items.reduce((s, i) => s + (i.amount2 ?? 0), 0), [items])

  const flat = useMemo(() => {
    if (!spec || spec.groupByClient) return []
    return [...items].sort((a, b) => compareBySort(a, b, sort, cellValue))
  }, [spec, items, sort])

  const groups = useMemo<Group[]>(() => {
    if (!spec?.groupByClient) return []
    const m = new Map<string, Group>()
    for (const i of items) {
      const k = i.clientId ?? 'n:' + i.client
      let g = m.get(k)
      if (!g) { g = { key: k, client: i.client, clientId: i.clientId, items: [], amount: 0, amount2: 0, count: 0, oldest: null }; m.set(k, g) }
      g.items.push(i); g.amount += i.amount; g.amount2 += i.amount2 ?? 0; g.count += 1
      if (i.late != null) g.oldest = Math.max(g.oldest ?? 0, i.late)
    }
    const arr = [...m.values()]
    const val = (g: Group, key: string): unknown => (key === 'client' ? g.client : key === 'count' ? g.count : key === 'late' ? g.oldest : g.amount)
    arr.sort((a, b) => compareBySort(a, b, sort, val))
    for (const g of arr) g.items.sort((a, b) => b.amount - a.amount)
    return arr
  }, [spec, items, sort])

  const toggle = (k: string) => setSort((p) => toggleSortKey(p, k))
  const open = spec != null
  const showLate = !!spec?.columns.some((c) => c.key === 'late')

  const renderCell = (c: DrillColumn, i: DrillItem) => {
    switch (c.key) {
      case 'client':
        return (
          <div className="min-w-0">
            <Link to={`/clients?q=${encodeURIComponent(i.client)}`} onClick={onClose} className="font-medium text-purple-700 hover:underline" data-testid="drill-client-link">{i.client}</Link>
            {i.dealId && (
              <button type="button" onClick={() => onOpenDeal(i.dealId!)} data-testid="drill-open-deal"
                className="mr-2 text-[11px] text-purple-600 hover:underline cursor-pointer" aria-label={`פתח את העסקה של ${i.client}`}>פתח עסקה</button>
            )}
          </div>
        )
      case 'desc': return <span className="text-xs text-muted-foreground whitespace-normal">{i.desc || '—'}</span>
      case 'invoice': return <span dir="ltr">{i.invoice || '—'}</span>
      case 'due': return <span dir="ltr">{dmy(i.due)}</span>
      case 'late': return i.late != null ? <span className="text-red-600">{i.late}</span> : '—'
      case 'planned': return <span dir="ltr">{dmy(i.planned)}</span>
      case 'paid': return <span dir="ltr">{dmy(i.paid)}</span>
      case 'date': return <span dir="ltr">{dmy(i.date)}</span>
      case 'text': return i.text || '—'
      case 'amount': return <span className="font-medium whitespace-nowrap">{money(i.amount)}</span>
      case 'amount2': return i.amount2 != null ? <span className="whitespace-nowrap">{money(i.amount2)}</span> : '—'
      case 'action': return i.action ?? null
      default: return null
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent dir="rtl" className="w-[min(1100px,calc(100vw-4rem))] sm:max-w-[min(1100px,calc(100vw-4rem))]" data-testid="drilldown-dialog">
        <DialogHeader>
          <DialogTitle data-testid="drill-title">{spec?.title}</DialogTitle>
          <DialogDescription data-testid="drill-subtitle">
            {loading ? 'טוען…' : error ? '' : `${items.length} פריטים · ${money(totalAmount)}${spec?.subtitle ? ' · ' + spec.subtitle : ''}`}
          </DialogDescription>
        </DialogHeader>

        {spec?.link && (
          <div className="-mt-2">
            <Link to={spec.link.to} onClick={onClose} className="text-sm text-purple-700 hover:underline" data-testid="drill-link">{spec.link.label}</Link>
          </div>
        )}

        {error ? (
          <p className="py-8 text-center text-sm text-destructive" data-testid="drill-error">{error}</p>
        ) : loading ? (
          <p className="py-8 text-center text-sm text-muted-foreground" data-testid="drill-loading">טוען נתונים…</p>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground" data-testid="drill-empty">אין פריטים</p>
        ) : (
          <div className="max-h-[70vh] overflow-y-auto [&_[data-slot=table-container]]:overflow-visible">
            <Table>
              <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-background">
                <TableRow>
                  {spec!.columns.map((c) => {
                    const sortKey = spec!.groupByClient
                      ? (c.key === 'client' ? 'client' : c.key === 'amount' ? 'amount' : c.key === 'late' ? 'late' : null)
                      : (c.key === 'action' ? null : c.key)
                    const cls = cn('whitespace-normal', NUMERIC.includes(c.key) && 'w-[6.5rem]')
                    return sortKey ? (
                      <SortableHead key={c.key} col={sortKey} label={c.label} sort={sort} onToggle={toggle} className={cls} />
                    ) : (
                      <TableHead key={c.key} className={cn('text-right', cls)}>{c.label}</TableHead>
                    )
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {spec!.groupByClient
                  ? groups.map((g) => (
                    <GroupRows key={g.key} g={g} spec={spec!} renderCell={renderCell} showLate={showLate} onClose={onClose} onOpenDeal={onOpenDeal} />
                  ))
                  : flat.map((i) => (
                    <TableRow key={i.id} data-testid="drill-row">
                      {spec!.columns.map((c) => (
                        <TableCell key={c.key} className={cn('align-top', NUMERIC.includes(c.key) && 'text-right')}>{renderCell(c, i)}</TableCell>
                      ))}
                    </TableRow>
                  ))}
              </TableBody>
              <TableFooter>
                <TableRow className="bg-muted/50 font-semibold" data-testid="drill-totals">
                  {spec!.columns.map((c, idx) => (
                    <TableCell key={c.key} className="text-right">
                      {idx === 0 ? `${spec!.totalLabel ?? 'סה״כ'} (${items.length})` : c.key === 'amount' ? money(totalAmount) : c.key === 'amount2' && hasA2 ? money(totalAmount2) : ''}
                    </TableCell>
                  ))}
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function GroupRows({
  g, spec, renderCell, showLate, onClose, onOpenDeal,
}: {
  g: Group
  spec: DrillSpec
  renderCell: (c: DrillColumn, i: DrillItem) => ReactNode
  showLate: boolean
  onClose: () => void
  onOpenDeal: (dealId: string) => void
}) {
  const span = spec.columns.length
  const amountIdx = spec.columns.findIndex((c) => c.key === 'amount')
  return (
    <>
      <TableRow className="bg-purple-50/60 hover:bg-purple-50/60" data-testid="drill-group">
        <TableCell colSpan={Math.max(1, amountIdx)} className="font-semibold">
          <Link to={`/clients?q=${encodeURIComponent(g.client)}`} onClick={onClose} className="text-purple-800 hover:underline" data-testid="drill-client-link">{g.client}</Link>
          <span className="mr-2 text-xs font-normal text-muted-foreground">
            {g.count} {g.count === 1 ? 'חיוב' : 'חיובים'}{showLate && g.oldest != null ? ` · הוותיק ביותר ${g.oldest} ימי איחור` : ''}
          </span>
        </TableCell>
        <TableCell className="font-semibold whitespace-nowrap">{money(g.amount)}</TableCell>
        {span - amountIdx - 1 > 0 && <TableCell colSpan={span - amountIdx - 1} />}
      </TableRow>
      {g.items.map((i) => (
        <TableRow key={i.id} data-testid="drill-row">
          {spec.columns.map((c) => (
            <TableCell key={c.key} className="align-top">
              {c.key === 'client' ? <GroupDealLink i={i} onOpenDeal={onOpenDeal} /> : renderCell(c, i)}
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  )
}

// Inside a client group the name is already in the header, so the first cell only offers the deal link.
function GroupDealLink({ i, onOpenDeal }: { i: DrillItem; onOpenDeal: (dealId: string) => void }) {
  return i.dealId ? (
    <button type="button" onClick={() => onOpenDeal(i.dealId!)} data-testid="drill-open-deal"
      className="text-[11px] text-purple-600 hover:underline cursor-pointer" aria-label={`פתח את העסקה של ${i.client}`}>פתח עסקה</button>
  ) : <span className="text-muted-foreground">—</span>
}
