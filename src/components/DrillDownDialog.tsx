// Repair 49 — ONE reusable drill-down for the admin dashboard's "תמונת מצב": the list behind a number.
// RTL dialog, sortable columns, totals row, optional grouping by client (amount · count · oldest days late),
// client name → /clients, "פתח עסקה" → the deal opens in place (TransactionDialog, owned by the host).
// Amounts are integer agorot; shekels appear only at render (fromAgorot / Intl).
// Repair 50: `readOnly` = the admin's /m/dashboard — a full-height sheet of cards, NO write and NO navigation of any kind
// (no "פתח עסקה", no "הפק" action column, no client link to /clients, no "פתח בדוחות חיוב", no group action).
// `groupAction` (desktop) renders a per-client action in the group header (the payment-reminder button).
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
  /** Repair 62: the 'client' cell is not a client (an expense, a tax, a bonus) → plain text, no /clients link */
  plainClient?: boolean
}

export type DrillColumnKey = 'client' | 'desc' | 'invoice' | 'due' | 'late' | 'planned' | 'paid' | 'date' | 'text' | 'amount' | 'amount2' | 'action'
export type DrillColumn = { key: DrillColumnKey; label: string }

export type DrillSpec = {
  /** stable id — the host re-renders the spec from live data, the dialog only keys state on it */
  id: string
  title: string
  subtitle?: string
  /** Repair 66: one line shown at the top of the list (e.g. the month's target and gap) */
  topNote?: string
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

export type GroupInfo = { clientId: string | null; client: string; items: DrillItem[] }

export default function DrillDownDialog({
  spec, loading = false, error = null, onClose, onOpenDeal, readOnly = false, groupAction,
}: {
  spec: DrillSpec | null
  loading?: boolean
  error?: string | null
  onClose: () => void
  /** Opens the deal in place. The host closes this dialog first and reopens it when the deal closes. */
  onOpenDeal: (dealId: string) => void
  /** Repair 50: the mobile, view-only variant (full-height sheet, plain text, no actions or links). */
  readOnly?: boolean
  /** Repair 50 (desktop only): an action rendered in each client group header (group-by-client lists). */
  groupAction?: (g: GroupInfo) => ReactNode
}) {
  const [sort, setSort] = useState<SortState>({ key: 'amount', dir: 'desc' })
  const [lastSpecId, setLastSpecId] = useState<string | null>(null)
  if (spec && spec.id !== lastSpecId) {
    setLastSpecId(spec.id)
    const first = spec.groupByClient ? 'amount' : spec.columns.find((c) => c.key === 'late') ? 'late' : spec.columns.find((c) => c.key === 'due') ? 'due' : 'amount'
    setSort({ key: first, dir: first === 'due' ? 'asc' : 'desc' })
  }

  const items = spec?.items ?? []
  const columns = useMemo(() => (spec ? (readOnly ? spec.columns.filter((c) => c.key !== 'action') : spec.columns) : []), [spec, readOnly])
  const hasA2 = !!columns.some((c) => c.key === 'amount2')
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
  const showLate = !!columns.some((c) => c.key === 'late')

  const renderCell = (c: DrillColumn, i: DrillItem) => {
    switch (c.key) {
      case 'client':
        if (readOnly || i.plainClient) return <span className="font-medium" data-testid="drill-client-text">{i.client}</span>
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
      <DialogContent
        dir="rtl"
        className={readOnly
          ? 'top-0 left-0 h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 grid-rows-[auto_1fr_auto] gap-2 rounded-none p-0 sm:max-w-none [&>[data-slot=dialog-close]]:top-3'
          : 'w-[min(1100px,calc(100vw-4rem))] sm:max-w-[min(1100px,calc(100vw-4rem))]'}
        data-testid="drilldown-dialog"
        data-variant={readOnly ? 'sheet' : 'dialog'}
      >
        <DialogHeader className={readOnly ? 'px-4 pt-4' : undefined}>
          <DialogTitle data-testid="drill-title">{spec?.title}</DialogTitle>
          <DialogDescription data-testid="drill-subtitle">
            {loading ? 'טוען…' : error ? '' : `${items.length} פריטים · ${money(totalAmount)}${spec?.subtitle ? ' · ' + spec.subtitle : ''}`}
          </DialogDescription>
          {spec?.topNote && !loading && !error && (
            <p className="text-sm font-medium text-foreground" data-testid="drill-top-note">{spec.topNote}</p>
          )}
        </DialogHeader>

        {spec?.link && !readOnly && (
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
        ) : readOnly ? (
          <SheetBody
            spec={spec!} columns={columns} groups={groups} flat={flat} sort={sort} onSort={(k) => setSort((p) => ({ key: k, dir: p.key === k ? p.dir : (k === 'client' || k === 'due' || k === 'planned' || k === 'paid' || k === 'date') ? 'asc' : 'desc' }))}
            onToggleDir={() => setSort((p) => ({ ...p, dir: p.dir === 'asc' ? 'desc' : 'asc' }))}
            totalAmount={totalAmount} totalAmount2={totalAmount2} hasA2={hasA2} showLate={showLate} count={items.length}
            groupAction={groupAction}
          />
        ) : (
          <div className="max-h-[70vh] overflow-y-auto [&_[data-slot=table-container]]:overflow-visible">
            <Table>
              <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-background">
                <TableRow>
                  {columns.map((c) => {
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
                    <GroupRows key={g.key} g={g} spec={spec!} renderCell={renderCell} showLate={showLate} onClose={onClose} onOpenDeal={onOpenDeal} groupAction={groupAction} />
                  ))
                  : flat.map((i) => (
                    <TableRow key={i.id} data-testid="drill-row">
                      {columns.map((c) => (
                        <TableCell key={c.key} className={cn('align-top', NUMERIC.includes(c.key) && 'text-right')}>{renderCell(c, i)}</TableCell>
                      ))}
                    </TableRow>
                  ))}
              </TableBody>
              <TableFooter>
                <TableRow className="bg-muted/50 font-semibold" data-testid="drill-totals">
                  {columns.map((c, idx) => (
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
  g, spec, renderCell, showLate, onClose, onOpenDeal, groupAction,
}: {
  g: Group
  spec: DrillSpec
  renderCell: (c: DrillColumn, i: DrillItem) => ReactNode
  showLate: boolean
  onClose: () => void
  onOpenDeal: (dealId: string) => void
  groupAction?: (g: GroupInfo) => ReactNode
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
          {groupAction && <span className="mr-3 inline-flex align-middle" data-testid="drill-group-action">{groupAction({ clientId: g.clientId, client: g.client, items: g.items })}</span>}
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

// ── Repair 50: the view-only mobile sheet (cards instead of a wide table; no horizontal scroll at 375px) ──
function SheetBody({
  spec, columns, groups, flat, sort, onSort, onToggleDir, totalAmount, totalAmount2, hasA2, showLate, count, groupAction,
}: {
  /** Repair 51: the ONE action allowed on the read-only sheet (a file download). */
  groupAction?: (g: GroupInfo) => ReactNode
  spec: DrillSpec
  columns: DrillColumn[]
  groups: Group[]
  flat: DrillItem[]
  sort: SortState
  onSort: (key: string) => void
  onToggleDir: () => void
  totalAmount: number
  totalAmount2: number
  hasA2: boolean
  showLate: boolean
  count: number
}) {
  const sortable = spec.groupByClient
    ? columns.filter((c) => c.key === 'client' || c.key === 'amount' || c.key === 'late')
    : columns
  const a1 = columns.find((c) => c.key === 'amount')
  const a2 = columns.find((c) => c.key === 'amount2')
  // label: value pairs under the client/description/amount head of a card
  const meta = (i: DrillItem) => columns.filter((c) => !['client', 'desc', 'amount', 'amount2', 'action'].includes(c.key)).map((c) => {
    const v = cellValue(i, c.key)
    const text = c.key === 'invoice' ? (i.invoice || '—')
      : c.key === 'late' ? (i.late != null ? String(i.late) : '—')
      : c.key === 'text' ? (i.text || '—')
      : dmy(v as string | null)
    return { key: c.key, label: c.label, text, red: c.key === 'late' && i.late != null }
  })
  const card = (i: DrillItem, showClient: boolean) => (
    <li key={i.id} className="rounded-lg border bg-background p-3" data-testid="drill-row">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {showClient && <p className="font-medium" data-testid="drill-client-text">{i.client}</p>}
          {i.desc && <p className="text-xs text-muted-foreground whitespace-normal break-words">{i.desc}</p>}
        </div>
        <div className="shrink-0 text-left">
          <p className="font-semibold whitespace-nowrap">{money(i.amount)}</p>
          {hasA2 && a2 && <p className="text-xs text-muted-foreground whitespace-nowrap">{i.amount2 != null ? money(i.amount2) : '—'}</p>}
        </div>
      </div>
      {meta(i).length > 0 && (
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          {meta(i).map((m) => (
            <div key={m.key} className="min-w-0">
              <dt className="text-muted-foreground">{m.label}</dt>
              <dd className={cn('whitespace-normal break-words', m.red && 'text-red-600')} dir={m.key === 'late' || m.key === 'text' ? undefined : 'ltr'} style={{ textAlign: 'right' }}>{m.text}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  )
  return (
    <>
      <div className="min-h-0 overflow-y-auto px-4 pb-2" data-testid="drill-scroll">
        <div className="mb-3 flex items-center gap-2 text-xs">
          <label className="text-muted-foreground" htmlFor="drill-sort">מיון לפי</label>
          <select
            id="drill-sort" data-testid="drill-sort" value={sort.key} onChange={(e) => onSort(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
          >
            {sortable.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          <button type="button" onClick={onToggleDir} data-testid="drill-sort-dir" aria-label="הפוך סדר מיון" className="h-8 rounded-md border px-3 text-sm">
            {sort.dir === 'asc' ? 'עולה ↑' : 'יורד ↓'}
          </button>
        </div>
        {spec.groupByClient ? (
          <div className="space-y-4">
            {groups.map((g) => (
              <section key={g.key} data-testid="drill-group">
                <div className="mb-1.5 flex items-baseline justify-between gap-2 rounded-md bg-purple-50/70 px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-purple-900" data-testid="drill-client-text">{g.client}</p>
                    <p className="text-xs text-muted-foreground">
                      {g.count} {g.count === 1 ? 'חיוב' : 'חיובים'}{showLate && g.oldest != null ? ` · הוותיק ביותר ${g.oldest} ימי איחור` : ''}
                    </p>
                  </div>
                  <p className="shrink-0 font-semibold whitespace-nowrap">{money(g.amount)}</p>
                </div>
                {groupAction && <div className="mb-1.5 flex justify-start" data-testid="drill-group-action">{groupAction({ clientId: g.clientId, client: g.client, items: g.items })}</div>}
                <ul className="space-y-2">{g.items.map((i) => card(i, false))}</ul>
              </section>
            ))}
          </div>
        ) : (
          <ul className="space-y-2">{flat.map((i) => card(i, true))}</ul>
        )}
      </div>
      <div className="border-t bg-muted px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] font-semibold" data-testid="drill-totals">
        <div className="flex items-center justify-between gap-2">
          <span>{spec.totalLabel ?? 'סה״כ'} ({count})</span>
          <span className="whitespace-nowrap">{a1 ? money(totalAmount) : ''}</span>
        </div>
        {hasA2 && a2 && (
          <div className="mt-0.5 flex items-center justify-between gap-2 text-xs font-normal text-muted-foreground">
            <span>{a2.label}</span><span className="whitespace-nowrap">{money(totalAmount2)}</span>
          </div>
        )}
      </div>
    </>
  )
}
