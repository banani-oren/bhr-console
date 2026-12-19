// Repair 68 — "לאן הלך הכסף החודש" (Oren 12/12/2026): where the money of a month went, by category, from the imported
// bank + card movements (finance_movements, by the bank's charge date). A VIEW, not a budget: no caps, no limits, no alerts.
// The savable categories come first ("איפה אפשר לשפר"); the fixed / mandatory ones are compact below. "לא משויך" lets the
// admin pick a category per merchant (finance_assign_merchant → rule + recategorise; audit-logged). Desktop only.
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, Loader2, PieChart, RefreshCw } from 'lucide-react'
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import DrillDownDialog, { type DrillColumn, type DrillSpec } from '@/components/DrillDownDialog'
import { ConnectOutlookButton, useMailConnection } from '@/components/OutlookConnectionSection'
import { HE_MONTHS, type CfCardSchedule } from '@/lib/cashflow'
import { CF_KEYS, assignMerchantCategory, cfErrorText, useFinanceCategories, useFinanceMovements, useFinanceSyncState } from '@/lib/cashflowData'
import {
  cardChargesNote, cardLabel, monthSpending, monthsAvailable, payerLabel, reconcile, revenueEquivalent, revenueFactor, PROVIDER_LABEL,
  type CatRow, type FinMov,
} from '@/lib/financeMoney'
import { syncFinance } from '@/lib/outlookMail'
import { PRIVATE_CATEGORY, PRIVATE_SUGGESTION, toCategoryRules, unapprovedPrivate, type RuleApproval } from '@/lib/expenseMatch'
import { RECON_KEYS, useCategoryRules, useReconDecisions, useRuleApprovals } from '@/lib/expenseReconData'
import { cn } from '@/lib/utils'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag: number) => ILS0.format(Math.round(ag / 100))
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
/** dd/MM/yyyy HH:mm, Asia/Jerusalem */
const stamp = (ts: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]))
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}
const ymLabel = (ym: string) => `${HE_MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
/** chart colours — deliberately NOT the Repair 67 money-state colours (green / orange / rose) */
const SAVABLE_FILL = '#7c3aed' // violet-600
const FIXED_FILL = '#64748b' // slate-500

const MOV_COLS: DrillColumn[] = [
  { key: 'client', label: 'בית עסק / תיאור' },
  { key: 'desc', label: 'שולם מ' },
  { key: 'date', label: 'תאריך עסקה' },
  { key: 'planned', label: 'יורד מהבנק' },
  { key: 'text', label: 'הערה' },
  { key: 'amount', label: 'סכום' },
]
const movItems = (ms: FinMov[]) => ms.map((m) => ({
  id: m.id, dealId: null, clientId: null, client: m.description.trim(), desc: payerLabel(m), date: m.txn_date, planned: m.charge_date,
  // Repair 71: + the provider's note, a non-ordinary transaction type and the bank reference (additive)
  text: [m.original_currency && m.original_currency !== 'ILS' && m.original_amount != null ? `${(m.original_amount / 100).toFixed(2)} ${m.original_currency}` : m.amount < 0 ? 'זיכוי' : m.kind === 'transfer' ? 'העברה' : null,
    m.provider_note || null, m.txn_type && m.txn_type !== 'רגילה' ? m.txn_type : null, m.reference ? `אסמכתא ${m.reference}` : null].filter(Boolean).join(' · ') || null,
  amount: m.amount, plainClient: true,
}))

function Delta({ row }: { row: CatRow }) {
  if (row.delta == null || row.avg6 == null) return <span className="text-xs text-muted-foreground">—</span>
  if (row.delta === 0) return <span className="text-xs text-muted-foreground">כמו הממוצע</span>
  const up = row.delta > 0
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-xs font-medium tabular-nums', up ? 'text-red-600' : 'text-green-700')} data-testid={`wm-delta-${row.id}`} data-dir={up ? 'up' : 'down'}>
      {up ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}<span dir="ltr">{money(Math.abs(row.delta))}</span>
    </span>
  )
}

export default function WhereMoneyWent({ today, schedules, vatBp, advanceBp }: { today: string; schedules: CfCardSchedule[]; vatBp: number; advanceBp: number }) {
  const qc = useQueryClient()
  const movQ = useFinanceMovements()
  const catQ = useFinanceCategories()
  const syncQ = useFinanceSyncState()
  const connQ = useMailConnection()
  const [open, setOpen] = useState(true)
  const months = useMemo(() => monthsAvailable(movQ.data ?? [], today), [movQ.data, today])
  const [ym, setYm] = useState(today.slice(0, 7))
  const [drill, setDrill] = useState<DrillSpec | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [needsConsent, setNeedsConsent] = useState(false)

  // Repair 82: "פרטי בכרטיס העסקי" that Oren neither marked nor approved by a rule is shown under "לא משויך" with "הצעה: …?"
  const rulesQ = useCategoryRules(), apprQ = useRuleApprovals(), decQ = useReconDecisions()
  const suggested = useMemo(() => {
    const out = new Set<string>()
    if (!movQ.data || !catQ.data || !rulesQ.data || !apprQ.data) return out
    const names = new Map(catQ.data.map((c) => [c.id, c.name]))
    const rules = toCategoryRules(rulesQ.data, names)
    const marked = new Set((decQ.data ?? []).filter((d) => !d.revoked_at && d.decision === 'private' && d.movement_id).map((d) => d.movement_id!))
    for (const m of movQ.data) {
      const category = m.category_id ? names.get(m.category_id) ?? null : null
      if (category === PRIVATE_CATEGORY && !marked.has(m.id) && unapprovedPrivate({ ...m, category }, rules, apprQ.data as RuleApproval[])) out.add(m.id)
    }
    return out
  }, [movQ.data, catQ.data, rulesQ.data, apprQ.data, decQ.data])
  const movs = useMemo(() => (movQ.data && suggested.size ? movQ.data.map((m) => (suggested.has(m.id) ? { ...m, category_id: null } : m)) : movQ.data), [movQ.data, suggested])
  const suggestedMerchants = useMemo(() => new Set((movQ.data ?? []).filter((m) => suggested.has(m.id)).map((m) => m.merchant_norm)), [movQ.data, suggested])
  const data = useMemo(() => (movs && catQ.data ? monthSpending(movs, catQ.data, ym) : null), [movs, catQ.data, ym])
  const recon = useMemo(() => (movQ.data ? reconcile(movQ.data, ym, today) : []), [movQ.data, ym, today])
  const pending = useMemo(() => (ym === today.slice(0, 7) && movQ.data ? cardChargesNote(schedules, movQ.data, ym, today).filter((c) => !c.done) : []), [schedules, movQ.data, ym, today])
  const factor = revenueFactor(vatBp, advanceBp)
  const factorTip = `כל ₪1 הכנסה כולל מע״מ משאיר אחרי מע״מ (${vatBp / 100}%) ומקדמות (${advanceBp / 100}%) כ-₪${(1 / factor).toFixed(2)} — לכן חיסכון של ₪1 שווה כ-₪${factor.toFixed(2)} פחות הכנסה נדרשת`
  const filesMissing = needsConsent || (connQ.data != null && (!connQ.data.connected || !!connQ.data.last_error || !connQ.data.files_ok))
  const lastSync = syncQ.data?.last_synced_at ?? null

  const runSync = async () => {
    setSyncing(true); setSyncMsg(null)
    const r = await syncFinance()
    setSyncing(false)
    if (!r.ok) {
      // needs_consent: the amber reconnect box (with its button) already says it — no second, red copy
      if (r.code === 'needs_consent') { setNeedsConsent(true); return }
      setSyncMsg({ ok: false, text: r.error }); return
    }
    setNeedsConsent(false)
    setSyncMsg({ ok: true, text: r.data.rows_inserted > 0 ? `נקלטו ${r.data.rows_inserted} תנועות חדשות` : 'אין תנועות חדשות' })
    for (const k of [CF_KEYS.movements, CF_KEYS.finSync, CF_KEYS.balances]) void qc.invalidateQueries({ queryKey: k })
    void qc.invalidateQueries({ queryKey: ['mail_connection'] })
  }

  const openCat = (r: CatRow) => setDrill({
    id: `wm:${ym}:${r.id}`, title: `${r.name} — ${ymLabel(ym)}`,
    subtitle: `לפי מועד החיוב בבנק · כולל מע״מ${r.avg6 != null ? ` · ממוצע ${r.avgMonths} החודשים הקודמים ${money(r.avg6)}` : ''}`,
    columns: MOV_COLS, items: movItems(r.movements),
  })
  const chartRows = data ? [...data.savable, ...data.fixed].filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 10)
    .map((r) => ({ name: r.name, value: Math.round(r.amount / 100), savable: r.savable, row: r })) : []

  return (
    <Card className="min-w-0" data-testid="cf-block-where">
      <CardContent className="space-y-3 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="wm-toggle" className="flex items-center gap-2 text-right text-base font-semibold cursor-pointer">
            {open ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}
            <PieChart className="size-4 text-violet-600" /> לאן הלך הכסף החודש
          </button>
          {open && (
            <>
              <select value={ym} onChange={(e) => setYm(e.target.value)} data-testid="wm-month" aria-label="חודש"
                className="h-8 rounded-md border bg-background px-2 text-sm">
                {months.map((m) => <option key={m} value={m}>{ymLabel(m)}</option>)}
              </select>
              <span className="ms-auto flex items-center gap-2 text-xs text-muted-foreground" data-testid="wm-sync-line">
                עודכן לאחרונה: {lastSync ? stamp(lastSync) : '—'} ·
                <button type="button" onClick={() => void runSync()} disabled={syncing} data-testid="wm-sync-btn"
                  className="inline-flex items-center gap-1 text-purple-700 underline-offset-2 hover:underline disabled:opacity-60 cursor-pointer">
                  {syncing ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} {syncing ? 'מסנכרן…' : 'סנכרן'}
                </button>
              </span>
            </>
          )}
        </div>
        {open && (
          <div className="space-y-3" data-testid="wm-body">
            {filesMissing && (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="wm-reconnect">
                <span>כדי לסנכרן דפי בנק ואשראי — חבר מחדש את חשבון מיקרוסופט (הרשאת קריאת קבצים)</span>
                <ConnectOutlookButton reconnect={!!connQ.data?.connected} />
              </div>
            )}
            {syncMsg && <p className={cn('text-sm', syncMsg.ok ? 'text-green-700' : 'text-red-700')} role={syncMsg.ok ? 'status' : 'alert'} data-testid="wm-sync-msg">{syncMsg.text}</p>}
            <p className="text-xs text-muted-foreground" data-testid="wm-note">
              לפי מועד החיוב בבנק · כרטיסים: עד החיוב האחרון שנקלט · הסכומים כפי שירדו מהחשבון (כולל מע״מ)
              {pending.length > 0 && <> · {pending.map((c) => `${cardLabel(c.card)} — חיוב ${dm(c.date)} ${c.imported ? 'טרם ירד מהבנק' : 'טרם נקלט'}`).join(' · ')}</>}
            </p>

            {(movQ.isLoading || catQ.isLoading) && <p className="py-6 text-center text-sm text-muted-foreground" data-testid="wm-loading">טוען תנועות…</p>}
            {(movQ.error || catQ.error) && (
              <div className="space-y-2 py-4 text-center" data-testid="wm-error">
                <p className="text-sm text-destructive">לא ניתן לטעון את התנועות: {cfErrorText(movQ.error ?? catQ.error)}</p>
                <Button size="sm" variant="outline" onClick={() => { void movQ.refetch(); void catQ.refetch() }}><RefreshCw className="size-4" /> נסה שוב</Button>
              </div>
            )}
            {data && !data.hasData && <p className="rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground" data-testid="wm-empty">אין תנועות שנקלטו ל{ymLabel(ym)}</p>}

            {data && data.hasData && (
              <>
                <p className="text-sm" data-testid="wm-savable-sentence" data-agorot={data.savableTotal}>
                  הוצאות שניתן לשפר החודש: <span dir="ltr" className="font-bold tabular-nums">{money(data.savableTotal)}</span> ({data.savablePct}% מכלל ההוצאות · <span dir="ltr" className="tabular-nums">{money(data.total)}</span>)
                </p>
                <div className="grid gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                  {/* ── Section 1: איפה אפשר לשפר ── */}
                  <section className="min-w-0 space-y-1.5 rounded-lg border border-violet-200 bg-violet-50/40 p-3" data-testid="wm-savable">
                    <h3 className="text-sm font-semibold text-violet-900">איפה אפשר לשפר</h3>
                    {data.savable.length === 0 && <p className="text-sm text-muted-foreground">אין הוצאות בקטגוריות שניתן לשפר החודש</p>}
                    {data.savable.map((r) => {
                      const x = Math.round(r.amount * 0.2)
                      return (
                        <button key={r.id} type="button" onClick={() => openCat(r)} data-testid={`wm-row-${r.id}`} data-agorot={r.amount}
                          className="block w-full rounded-md border bg-background px-3 py-2 text-right hover:border-violet-300 cursor-pointer">
                          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                            <span className="font-medium">{r.name}</span>
                            <span dir="ltr" className="font-bold tabular-nums">{money(r.amount)}</span>
                            <span className="text-xs text-muted-foreground">ממוצע 6 חודשים: {r.avg6 != null ? <span dir="ltr" className="tabular-nums">{money(r.avg6)}</span> : '—'}</span>
                            <Delta row={r} />
                          </span>
                          {r.top.length > 0 && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{r.top.map((t) => `${t.merchant} ${money(t.amount)}`).join(' · ')}</span>}
                          {x > 0 && (
                            <span className="mt-0.5 block text-xs text-violet-800" title={factorTip} data-testid={`wm-save-${r.id}`}>
                              חיסכון של 20% כאן ≈ <span dir="ltr" className="tabular-nums">{money(x)}</span> בחודש ≈ <span dir="ltr" className="tabular-nums">{money(revenueEquivalent(x, vatBp, advanceBp))}</span> פחות ביעד ההכנסות
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </section>
                  {/* ── chart ── */}
                  <section className="min-w-0 rounded-lg border p-3" data-testid="wm-chart">
                    <h3 className="mb-1 text-sm font-semibold">הקטגוריות הגדולות החודש</h3>
                    <div className="h-64" dir="ltr">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chartRows} layout="vertical" margin={{ top: 4, right: 8, bottom: 4, left: 8 }}>
                          <XAxis type="number" tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `₪${Math.round(v / 1000)}K` : `₪${v}`)} fontSize={11} reversed />
                          <YAxis type="category" dataKey="name" width={150} fontSize={11} orientation="right" tickLine={false} />
                          <Tooltip formatter={(v) => ILS0.format(Number(v))} />
                          <Bar dataKey="value" name="סכום" radius={[3, 3, 3, 3]} onClick={(d) => { const row = (d as unknown as { row?: CatRow }).row; if (row) openCat(row) }} cursor="pointer">
                            {chartRows.map((r) => <Cell key={r.name} fill={r.savable ? SAVABLE_FILL : FIXED_FILL} />)}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <p className="mt-1 flex gap-3 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm" style={{ background: SAVABLE_FILL }} />ניתן לשפר</span>
                      <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm" style={{ background: FIXED_FILL }} />קבוע וחובה</span>
                    </p>
                  </section>
                </div>

                {/* ── Section 2: הוצאות קבועות וחובה (compact) ── */}
                <section className="space-y-1 rounded-lg border p-3" data-testid="wm-fixed">
                  <h3 className="text-sm font-semibold">הוצאות קבועות וחובה</h3>
                  <div className="grid gap-x-4 gap-y-0.5 sm:grid-cols-2 xl:grid-cols-3">
                    {data.fixed.map((r) => (
                      <button key={r.id} type="button" onClick={() => openCat(r)} data-testid={`wm-row-${r.id}`} data-agorot={r.amount}
                        className="flex items-baseline justify-between gap-2 rounded px-1 py-0.5 text-right text-sm hover:bg-muted cursor-pointer">
                        <span className="truncate">{r.name}</span>
                        <span className="flex shrink-0 items-baseline gap-2"><span dir="ltr" className="tabular-nums">{money(r.amount)}</span><Delta row={r} /></span>
                      </button>
                    ))}
                  </div>
                  {data.unassigned && (
                    <button type="button" onClick={() => setAssignOpen(true)} data-testid="wm-unassigned" data-agorot={data.unassigned.amount}
                      className="mt-1 flex w-full items-center justify-between gap-2 rounded-md border border-dashed px-2 py-1.5 text-right text-sm hover:bg-muted cursor-pointer">
                      <span>לא משויך · {data.unassigned.movements.length} תנועות <span className="text-xs text-purple-700 underline">שייך לקטגוריה</span></span>
                      <span dir="ltr" className="tabular-nums">{money(data.unassigned.amount)}</span>
                    </button>
                  )}
                </section>

                {/* ── reconciliation per card ── */}
                {recon.length > 0 && (
                  <p className="text-xs text-muted-foreground" data-testid="wm-recon">
                    התאמה לבנק: {recon.map((l) => (
                      <span key={`${l.provider}${l.charge_date}`} className="me-2 inline-block" data-testid="wm-recon-line" data-status={l.status}>
                        {PROVIDER_LABEL[l.provider]} {dm(l.charge_date)} — {l.status === 'match' ? <span className="text-green-700">תואם</span>
                          : l.status === 'pending' ? 'טרם ירד מהבנק'
                          : l.status === 'missing_file' ? <span className="text-amber-700">חיוב בבנק <span dir="ltr">{money(l.bank ?? 0)}</span> בלי קובץ כרטיס</span>
                          : <span className="text-amber-700">פער <span dir="ltr">{money(Math.abs((l.bank ?? 0) - l.cards))}</span></span>}
                      </span>
                    ))}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </CardContent>
      <DrillDownDialog spec={drill} onClose={() => setDrill(null)} onOpenDeal={() => undefined} />
      {data?.unassigned && catQ.data && (
        <AssignDialog open={assignOpen} onClose={() => setAssignOpen(false)} merchants={data.unassignedMerchants} suggestedMerchants={suggestedMerchants}
          categories={catQ.data.filter((c) => c.name !== 'לא משויך')}
          onDone={() => { void qc.invalidateQueries({ queryKey: CF_KEYS.movements }); void qc.invalidateQueries({ queryKey: RECON_KEYS.categoryRules }) }} />
      )}
    </Card>
  )
}

function AssignDialog({ open, onClose, merchants, categories, onDone, suggestedMerchants }: {
  open: boolean; onClose: () => void; suggestedMerchants?: Set<string>
  merchants: { merchant: string; description: string; count: number; amount: number }[]
  categories: { id: string; name: string; savable: boolean }[]
  onDone: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, string>>({})
  const assign = async (merchant: string, categoryId: string) => {
    if (!categoryId) return
    setBusy(merchant); setErr(null)
    try {
      await assignMerchantCategory(merchant, categoryId)
      setDone((d) => ({ ...d, [merchant]: categories.find((c) => c.id === categoryId)?.name ?? '' }))
      onDone()
    } catch (e) { setErr(cfErrorText(e)) } finally { setBusy(null) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { onClose(); setDone({}); setErr(null) } }}>
      <DialogContent dir="rtl" className="sm:max-w-2xl" data-testid="wm-assign-dialog">
        <DialogHeader>
          <DialogTitle>לא משויך — שיוך לקטגוריה</DialogTitle>
          <DialogDescription>הבחירה נשמרת ככלל לבית העסק: כל התנועות שלו (גם בעבר) והתנועות הבאות ישויכו לקטגוריה. השינוי נרשם ביומן השינויים.</DialogDescription>
        </DialogHeader>
        {err && <p className="text-sm text-red-700" role="alert" data-testid="wm-assign-error">{err}</p>}
        {merchants.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">אין תנועות לא משויכות</p>}
        <div className="max-h-[60vh] space-y-1 overflow-y-auto">
          {merchants.map((m) => (
            <div key={m.merchant} className="flex items-center gap-2 rounded border px-2 py-1.5 text-sm" data-testid="wm-assign-row" data-merchant={m.merchant}>
              <span className="min-w-0 flex-1 truncate" title={m.description}>{m.description}{suggestedMerchants?.has(m.merchant) && <span className="ms-1 rounded bg-violet-50 px-1 text-[11px] text-violet-900" data-testid="wm-assign-suggestion">{PRIVATE_SUGGESTION}</span>}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{m.count} ·</span>
              <span dir="ltr" className="w-20 shrink-0 text-left tabular-nums">{money(m.amount)}</span>
              {done[m.merchant] ? (
                <span className="w-48 shrink-0 text-xs text-green-700" data-testid="wm-assign-done">שויך ל{done[m.merchant]} ✓</span>
              ) : (
                <select defaultValue="" disabled={busy != null} onChange={(e) => void assign(m.merchant, e.target.value)} aria-label={`קטגוריה ל${m.description}`}
                  data-testid="wm-assign-select" className="h-8 w-48 shrink-0 rounded-md border bg-background px-1 text-sm">
                  <option value="">{busy === m.merchant ? 'שומר…' : 'בחר קטגוריה…'}</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.savable ? ' (ניתן לשפר)' : ''}</option>)}
                </select>
              )}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
