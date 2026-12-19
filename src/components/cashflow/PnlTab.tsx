// Repair 78 — tab "רווח והפסד" of /cashflow (admin, desktop): the console's monthly P&L in עידית's structure, side by side
// with עידית's report (compare mode), every cell → the documents behind it + the likely reason of a difference; "תזרימי"
// = collected income vs actual payments (no comparison); PDF / CSV export; the account → section map is editable.
import { Fragment, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, FileDown, FileText, Loader2, Mail, RefreshCw, Settings2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useEntryChecks } from '@/lib/entryChecksData'
import { useReconData, reconErrorText } from '@/lib/expenseReconData'
import { coveredMonths, reconcileExpenses, toCategoryRules, unapprovedPrivate, PRIVATE_SUGGESTION, type RuleApproval } from '@/lib/expenseMatch'
import { ownerTransfers } from '@/lib/movementEvidence'
import {
  buildCashPnl, buildConsolePnl, compareWithIdit, diffReasons, missingPayslips, ytd, ESTIMATED_LABEL, PAYROLL_MAPPING, PAYSLIP_LABEL, UNMAPPED_SECTION,
  type CmpCell, type CmpRow, type Comparison, type PnlItem, type PnlMovement, type Reason, type ReasonCtx,
} from '@/lib/pnl'
import { KNOWN_SECTIONS } from '@/lib/iditPnl'
import { callPnlSync, downloadIditPdf, employerRelated, loadPayslipsAll, PNL_KEYS, saveAccountSection, usePayrollMonths, usePnlData, type PayrollMonth } from '@/lib/pnlData'
import { downloadBlob, downloadPnlPdf, MONTH_SHORT, pnlCsv, type PnlExportData, type PnlExportRow } from '@/lib/pnlExport'

const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const fmtIls = (ag: number) => ILS0.format(Math.round(ag / 100))
const nf = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 0 })
const fmtNum = (ag: number) => (Math.round(ag / 100) === 0 ? '0' : nf.format(Math.round(ag / 100)))
const MONTH_FULL = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
const dmy = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—')
const dmyTime = (iso: string) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

type Drill = { title: string; sub: string; items: PnlItem[]; cell: CmpCell | null; reasons: Reason[]; estimated: boolean }

export default function PnlTab({ today, vatBp }: { today: string; vatBp: number }) {
  const [params, setParams] = useSearchParams()
  const qc = useQueryClient()
  const thisYear = Number(today.slice(0, 4))
  const year = /^\d{4}$/.test(params.get('py') ?? '') ? Number(params.get('py')) : thisYear
  const view: 'accrual' | 'cash' = params.get('pv') === 'cash' ? 'cash' : 'accrual'
  // Repair 81: documents with an open "בדיקת הזנות" error (a dot on their P&L cells)
  const ecQ = useEntryChecks()
  const errIds = useMemo(() => new Set((ecQ.data ?? []).filter((r) => r.status === 'open' && r.severity === 'error').map((r) => r.paperless_expense_id)), [ecQ.data])
  const setParam = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v === null) n.delete(k); else n.set(k, v); return n }, { replace: true })
  const data = usePnlData(year)
  const recon = useReconData()
  const [compareOff, setCompareOff] = useState(false)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [drill, setDrill] = useState<Drill | null>(null)
  const [mapOpen, setMapOpen] = useState(false)
  const [busy, setBusy] = useState<null | 'idit' | 'income' | 'pdf' | 'payroll'>(null)
  const payrollQ = usePayrollMonths() // Repair 80
  const [slipsOpen, setSlipsOpen] = useState(false)
  const [slipProgress, setSlipProgress] = useState(0)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const defaultMonth = year < thisYear ? 11 : year > thisYear ? 0 : Math.max(0, Number(today.slice(5, 7)) - 2)
  const selMonth = /^(1[0-1]|[0-9])$/.test(params.get('pmo') ?? '') ? Number(params.get('pmo')) : defaultMonth

  const cats = useMemo(() => new Map((recon.categoriesQ.data ?? []).map((c) => [c.id, c.name])), [recon.categoriesQ.data])
  // Repair 82: "פרטי בכרטיס העסקי" counts as private only when Oren marked it or approved the rule — otherwise it stays an expense,
  // under the account "הצעה: פרטי בכרטיס העסקי?"
  const catRules = useMemo(() => (recon.categoryRulesQ.data ? toCategoryRules(recon.categoryRulesQ.data, cats) : []), [recon.categoryRulesQ.data, cats])
  const approvals = useMemo(() => (recon.approvalsQ.data ?? []) as RuleApproval[], [recon.approvalsQ.data])
  const markedPrivate = useMemo(() => new Set((recon.decisionsQ.data ?? []).filter((d) => !d.revoked_at && d.decision === 'private' && d.movement_id).map((d) => d.movement_id!)), [recon.decisionsQ.data])
  const movements = useMemo<PnlMovement[]>(() => (recon.movementsQ.data ?? []).map((m) => {
    const category = m.category_id ? cats.get(m.category_id) ?? null : null
    const suggestion = !markedPrivate.has(m.id) && unapprovedPrivate({ ...m, category }, catRules, approvals)
    return {
      id: m.id, source: m.source, kind: m.kind, category: suggestion ? PRIVATE_SUGGESTION : category,
      txn_date: m.txn_date, charge_date: m.charge_date, description: m.description, merchant_norm: m.merchant_norm, amount: m.amount,
    }
  }), [recon.movementsQ.data, cats, catRules, approvals, markedPrivate])
  const owner = useMemo(() => ownerTransfers(recon.movementsQ.data ?? [], recon.fingerprintsQ.data ?? []), [recon.movementsQ.data, recon.fingerprintsQ.data])
  const iditLines = data.current ? data.linesQ.data ?? null : null
  const hasIdit = !!iditLines
  const compare = view === 'accrual' && hasIdit && !compareOff
  // Repair 80: the current payslip of every employee × month (a newer one with other numbers replaced the older)
  const slips = useMemo(() => (payrollQ.data ?? []).filter((p) => p.is_current), [payrollQ.data])
  const slipsYear = useMemo(() => slips.filter((p) => p.work_month.startsWith(String(year))), [slips, year])
  const missingSlips = useMemo(() => missingPayslips(slips.map((p) => ({ employee: p.display_name, work_month: p.work_month }))).filter((x) => x.work_month.startsWith(String(year))), [slips, year])
  const badSlips = useMemo(() => (payrollQ.data ?? []).filter((p) => p.status === 'mismatch' && p.work_month.startsWith(String(year))), [payrollQ.data, year])

  const pnl = useMemo(() => {
    if (!data.incomeQ.data || !recon.expensesQ.data || !data.mapQ.data || !recon.movementsQ.data) return null
    if (view === 'cash') return buildCashPnl({ year, paid: data.paidQ.data ?? [], movements, ownerIds: new Set(owner.keys()) })
    return buildConsolePnl({
      year, income: data.incomeQ.data, movements,
      expenses: recon.expensesQ.data.map((e) => ({ id: e.id, doc_date: e.doc_date, account_name: e.account_name, supplier: e.supplier, doc_number: e.doc_number, amount: e.amount_total - e.vat, removed_at: e.removed_at })),
      map: new Map(data.mapQ.data.map((r) => [r.account, r.section])),
      iditAccounts: (iditLines ?? []).filter((l) => l.kind === 'line').map((l) => l.account),
      payslips: slipsYear.map((p) => ({ id: p.id, employee: p.display_name, work_month: p.work_month, gross: p.gross, employerBl: p.employer_bl, employerRelated: employerRelated(p) })),
    })
  }, [view, year, data.incomeQ.data, recon.expensesQ.data, data.mapQ.data, recon.movementsQ.data, data.paidQ.data, movements, owner, iditLines, slipsYear])
  const cmp: Comparison | null = useMemo(() => (pnl ? compareWithIdit(pnl, compare ? iditLines : null) : null), [pnl, compare, iditLines])

  const reasonCtx = useMemo<ReasonCtx | null>(() => {
    if (!compare || !recon.movementsQ.data || !recon.expensesQ.data || !recon.decisionsQ.data || !recon.aliasesQ.data) return null
    const r = reconcileExpenses({
      movements: recon.movementsQ.data.map((m) => ({ ...m, category: m.category_id ? cats.get(m.category_id) ?? null : null })), expenses: recon.expensesQ.data, decisions: recon.decisionsQ.data, aliases: recon.aliasesQ.data,
      coveredMonths: coveredMonths(recon.syncsQ.data ?? []), ownerTransferIds: new Set(owner.keys()), links: recon.linksQ.data ?? [], seriesRules: recon.rulesQ.data ?? [],
      categoryRules: catRules, approvals, // Repair 82
    })
    const movDate = new Map(movements.map((m) => [m.id, m.txn_date]))
    return {
      year, vatBp,
      missing: r.movements.filter((x) => x.status === 'missing').map((x) => ({ id: x.m.id, date: x.m.txn_date, merchant: x.m.description, amount: x.m.amount })),
      pending: (data.forwardsQ.data ?? []).map((f) => ({ date: movDate.get(f.movement_id) ?? f.created_at.slice(0, 10), subject: f.subject ?? '' })),
    }
  }, [compare, recon.movementsQ.data, recon.expensesQ.data, recon.decisionsQ.data, recon.aliasesQ.data, recon.syncsQ.data, recon.linksQ.data, recon.rulesQ.data, movements, cats, owner, year, vatBp, data.forwardsQ.data, catRules, approvals])

  const loading = data.loading || recon.loading || payrollQ.isLoading
  const error = data.error ?? recon.error // a payslip query failure never blocks the P&L — payroll falls back to the estimate
  const yearHasData = !!cmp && cmp.sections.some((s) => s.rows.some((r) => r.total.console !== 0 || (r.total.idit ?? 0) !== 0))
  const lastSync = (kind: 'income' | 'idit' | 'payroll') => (data.syncsQ.data ?? []).find((s) => s.kind === kind) ?? null

  const run = async (kind: 'idit' | 'income') => {
    setBusy(kind); setMsg(null)
    const r = await callPnlSync(kind === 'idit' ? 'load_idit' : 'sync_income')
    if (r.ok) {
      const added = Number((r as { added?: number }).added ?? 0)
      setMsg({ ok: true, text: kind === 'idit' ? (added ? `נטען דוח חדש מעידית (${added})` : 'לא נמצא דוח חדש מעידית — הדוח הקיים נשאר') : `סונכרנו ${Number((r as { stored?: number }).stored ?? 0)} מסמכי הכנסה מפייפרלס` })
      await qc.invalidateQueries({ queryKey: ['pnl'] })
    } else setMsg({ ok: false, text: r.error ?? 'שגיאה' })
    setBusy(null)
  }

  const runPayslips = async () => {
    setBusy('payroll'); setMsg(null); setSlipProgress(0)
    const r = await loadPayslipsAll(setSlipProgress)
    if (r.ok) {
      setMsg({ ok: true, text: r.read === 0 ? 'אין תלושים חדשים מעידית' : `נקראו ${r.read} קבצים מעידית · תלושים חדשים ${r.new}${r.replaced ? ` · תלושים מתוקנים ${r.replaced}` : ''}${r.mismatch ? ` · לא נקלטו ${r.mismatch}` : ''}` })
      await qc.invalidateQueries({ queryKey: ['pnl'] })
      await qc.invalidateQueries({ queryKey: ['cashflow'] })
    } else setMsg({ ok: false, text: r.error ?? 'שגיאה' })
    setBusy(null)
  }

  const openCell = (title: string, m: number | null, row: CmpRow | null, items: PnlItem[], cell: CmpCell | null) => {
    const reasons = row && cmp && reasonCtx && m !== null && compare ? diffReasons(cmp, row, m, reasonCtx) : []
    const fromSlips = !!row && m !== null && !!row.payslipMonths?.[m]
    setDrill({ title, sub: m === null ? `${year} · כל השנה` : `${MONTH_FULL[m]} ${year}${fromSlips ? ` · ${PAYSLIP_LABEL}` : ''}`, items, cell: compare ? cell : null, reasons, estimated: !!row?.estimated && !fromSlips })
  }

  const exportData = (): PnlExportData | null => {
    if (!cmp) return null
    const rows: PnlExportRow[] = []
    const push = (label: string, level: PnlExportRow['level'], cells: CmpCell[], total: CmpCell, withIdit: boolean) => {
      rows.push({ label, level, months: cells.map((c) => c.console), total: total.console })
      if (withIdit && compare) rows.push({ label: 'עידית', level: 'idit', months: cells.map((c) => c.idit), total: total.idit })
    }
    for (const s of cmp.sections) {
      rows.push({ label: s.name, level: 'section', months: Array(12).fill(null), total: null })
      for (const r of s.rows) push(r.account + (r.estimated ? ' (משוער)' : r.payslipMonths?.some(Boolean) ? ` (${PAYSLIP_LABEL})` : ''), 'account', r.cells, r.total, r.cells.some((c) => c.flagged) || r.total.flagged)
      push(`סה"כ ${s.name}`, 'subtotal', s.cells, s.total, true)
    }
    push(view === 'cash' ? 'רווח תזרימי' : 'רווח (הפסד) נקי', 'net', cmp.net, cmp.totals.net, true)
    return {
      title: `${view === 'cash' ? 'רווח תזרימי' : 'דוח רווח והפסד'} ${year} — BANANI HR`,
      subtitle: `לפני מע"מ, ₪${compare && data.current ? ` · מול דוח עידית מ-${dmy(data.current.as_of)}` : ''}${view === 'cash' ? ' · הכנסות שנגבו מול תשלומים בפועל' : ''}`,
      generatedAt: dmyTime(new Date().toISOString()), rows,
    }
  }
  const fileBase = `${view === 'cash' ? 'רווח תזרימי' : 'רווח והפסד'} ${year}`

  if (loading) return <Card><CardContent className="py-12 text-center text-muted-foreground" data-testid="pnl-loading">טוען רווח והפסד…</CardContent></Card>
  if (error) return (
    <Card><CardContent className="space-y-3 py-10 text-center" data-testid="pnl-error">
      <p className="text-destructive">לא ניתן לטעון את הרווח וההפסד: {reconErrorText(error)}</p>
      <Button variant="outline" onClick={() => { void data.refetchAll(); void recon.refetchAll() }}><RefreshCw className="size-4" /> נסה שוב</Button>
    </CardContent></Card>
  )

  const years = [thisYear + 0, thisYear - 1, thisYear - 2]
  const summary = cmp && compare ? [
    { label: 'הכנסות', cells: cmp.income },
    { label: 'הוצאות', cells: cmp.expenses },
    { label: 'רווח נקי', cells: cmp.net },
  ] : null
  const latestBad = data.latest && data.latest.status !== 'ok' ? data.latest : null

  return (
    <div className="space-y-3" data-testid="pnl-tab">
      <Card><CardContent className="space-y-3 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-sm">שנה
            <select className="h-8 rounded-md border bg-background px-2 text-sm" value={year} onChange={(e) => setParam('py', e.target.value === String(thisYear) ? null : e.target.value)} data-testid="pnl-year">
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <div className="flex gap-1 rounded-lg border p-0.5" role="tablist" aria-label="בסיס">
            <button type="button" role="tab" aria-selected={view === 'accrual'} onClick={() => setParam('pv', null)} data-testid="pnl-view-accrual"
              className={cn('rounded-md px-3 py-1 text-sm cursor-pointer', view === 'accrual' ? 'bg-purple-600 text-white' : 'hover:bg-muted')}>לפי מסמכים (כמו עידית)</button>
            <button type="button" role="tab" aria-selected={view === 'cash'} onClick={() => setParam('pv', 'cash')} data-testid="pnl-view-cash"
              className={cn('rounded-md px-3 py-1 text-sm cursor-pointer', view === 'cash' ? 'bg-purple-600 text-white' : 'hover:bg-muted')}>תזרימי</button>
          </div>
          {view === 'accrual' && (
            <label className={cn('flex items-center gap-1.5 text-sm', !hasIdit && 'opacity-50')} title={hasIdit ? undefined : 'אין דוח מעידית לשנה זו'}>
              <input type="checkbox" className="size-4 accent-purple-600" checked={compare} disabled={!hasIdit} onChange={(e) => setCompareOff(!e.target.checked)} data-testid="pnl-compare" />
              השווה לדוח עידית
            </label>
          )}
          <label className="flex items-center gap-1 text-sm">חודש
            <select className="h-8 rounded-md border bg-background px-2 text-sm" value={selMonth} onChange={(e) => setParam('pmo', e.target.value)} data-testid="pnl-month">
              {MONTH_FULL.map((m, i) => <option key={m} value={i}>{m}</option>)}
            </select>
          </label>
          <div className="ms-auto flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run('idit')} data-testid="pnl-load-idit">
              {busy === 'idit' ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />} טען דוח מעידית
            </Button>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run('income')} data-testid="pnl-sync-income">
              {busy === 'income' ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} סנכרן הכנסות מפייפרלס
            </Button>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={runPayslips} data-testid="pnl-load-payslips">
              {busy === 'payroll' ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />} טען תלושים{busy === 'payroll' && slipProgress ? ` (${slipProgress})` : ''}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMapOpen(true)} data-testid="pnl-map-btn"><Settings2 className="size-4" /> מיפוי חשבונות</Button>
            <Button size="sm" variant="outline" disabled={!yearHasData || busy !== null} data-testid="pnl-export-pdf"
              onClick={async () => { const d = exportData(); if (!d) return; setBusy('pdf'); try { await downloadPnlPdf(d, `${fileBase}.pdf`) } catch { setMsg({ ok: false, text: 'לא ניתן להפיק PDF' }) } setBusy(null) }}>
              {busy === 'pdf' ? <Loader2 className="size-4 animate-spin" /> : <FileDown className="size-4" />} PDF
            </Button>
            <Button size="sm" variant="outline" disabled={!yearHasData} data-testid="pnl-export-csv"
              onClick={() => { const d = exportData(); if (d) downloadBlob(new Blob([pnlCsv(d)], { type: 'text/csv;charset=utf-8' }), `${fileBase}.csv`) }}>
              <FileDown className="size-4" /> CSV
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" data-testid="pnl-status">
          {data.current ? (
            <span data-testid="pnl-idit-date">דוח עידית מ-{dmy(data.current.as_of)}
              {data.current.pdf_path && <button type="button" className="ms-1 cursor-pointer text-purple-700 underline" onClick={() => void downloadIditPdf(data.current!.pdf_path!, data.current!.attachment_name).catch(() => setMsg({ ok: false, text: 'לא ניתן להוריד את הקובץ' }))}>הורד</button>}
            </span>
          ) : <span data-testid="pnl-no-idit">אין דוח מעידית לשנת {year} — "טען דוח מעידית" מחפש אותו בתיבת הדואר</span>}
          {lastSync('income') && <span>הכנסות מפייפרלס: {dmyTime(lastSync('income')!.started_at)}{lastSync('income')!.status === 'error' ? ' (נכשל)' : ''}</span>}
          {lastSync('idit') && <span>בדיקת דואר אחרונה: {dmyTime(lastSync('idit')!.started_at)}</span>}
          {lastSync('payroll') && <span data-testid="pnl-payroll-sync">תלושים: {dmyTime(lastSync('payroll')!.started_at)}{lastSync('payroll')!.status === 'error' ? ' (נכשל)' : ''}</span>}
          <span>הסכומים לפני מע"מ, ₪</span>
          {compare && <span className="inline-flex items-center gap-1" data-testid="pnl-legend"><span className="rounded bg-amber-200/70 px-1 text-amber-900">1,234</span> = הסכום אצל עידית, כשיש פער מעל ₪50 או 5%</span>}
        </div>
        {latestBad && (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="pnl-idit-bad">
            דוח עידית מ-{dmy(latestBad.as_of ?? latestBad.received_at.slice(0, 10))}: {latestBad.error ?? 'לא נקלט'}{data.current ? ` · מוצג הדוח התקין האחרון (${dmy(data.current.as_of)})` : ''}
          </p>
        )}
        {view === 'accrual' && (slipsYear.length > 0 || badSlips.length > 0) && (
          <div className="space-y-1 rounded-md border bg-sky-50/40 px-3 py-2 text-xs" data-testid="pnl-payroll-note">
            <div><b>שכר עבודה {PAYSLIP_LABEL}</b> ({[...new Set(slipsYear.map((p) => p.work_month.slice(5, 7)))].sort().map((m) => Number(m)).join(', ')}/{year}); חודשים בלי תלוש — "משוער" מהבנק.
              <button type="button" className="ms-2 cursor-pointer text-purple-700 underline" onClick={() => setSlipsOpen((o) => !o)} data-testid="pnl-slips-toggle">{slipsOpen ? 'הסתר תלושים' : 'הצג תלושים'}</button>
            </div>
            <div className="text-muted-foreground" data-testid="pnl-payroll-mapping">{PAYROLL_MAPPING.map((m) => `${m.account} = ${m.from}`).join(' · ')}</div>
            {missingSlips.length > 0 && <div className="text-amber-900" data-testid="pnl-missing-slips">חסר תלוש מעידית: {missingSlips.map((x) => `${x.employee} ${x.work_month.slice(5, 7)}/${x.work_month.slice(0, 4)}`).join(' · ')}</div>}
            {badSlips.length > 0 && <div className="text-amber-900" data-testid="pnl-bad-slips">תלושים שלא נקלטו: {badSlips.map((x) => `${x.display_name} ${x.work_month.slice(5, 7)}/${x.work_month.slice(0, 4)} — ${x.error ?? 'לא נקלט'}`).join(' · ')}</div>}
          </div>
        )}
        {payrollQ.isError && view === 'accrual' && <p className="text-sm text-amber-900" data-testid="pnl-payroll-error">לא ניתן לטעון את התלושים כרגע — השכר מוצג משוער מהבנק</p>}
        {msg && <p className={cn('text-sm', msg.ok ? 'text-green-700' : 'text-destructive')} data-testid="pnl-msg">{msg.text}</p>}
        {view === 'cash' && <p className="text-xs text-muted-foreground" data-testid="pnl-cash-note">תזרימי: הכנסות שנגבו (לפני מע"מ, לפי תאריך התשלום) מול תשלומים בפועל מהבנק ומהכרטיסים העסקיים, לפי קטגוריה. לא כולל: חיובי כרטיס מרוכזים (נספרות העסקאות עצמן), העברות, החזר קרן הלוואות, חיסכון, פרטי, משיכות בעלים ותשלומי מע"מ. ללא השוואה לעידית.</p>}
      </CardContent></Card>

      {summary && (
        <div className="grid gap-2 md:grid-cols-3" data-testid="pnl-summary">
          {summary.map((s) => {
            const y = ytd(s.cells, selMonth), mo = s.cells[selMonth]
            return (
              <Card key={s.label}><CardContent className="space-y-1 py-3 text-sm">
                <div className="font-semibold">{s.label}</div>
                {[{ k: `מתחילת השנה (עד ${MONTH_FULL[selMonth]})`, c: y }, { k: MONTH_FULL[selMonth], c: mo }].map(({ k, c }) => (
                  <div key={k} className={cn('rounded px-2 py-1', c.flagged ? 'bg-amber-50' : 'bg-muted/40')} data-testid="pnl-summary-line">
                    <span className="text-xs text-muted-foreground">{k}: </span>
                    <span className="tabular-nums">קונסול {fmtIls(c.console)} · עידית {c.idit === null ? '—' : fmtIls(c.idit)} · פער <b className={cn(c.flagged && 'text-amber-800')} dir="ltr">{fmtIls(c.diff)}</b></span>
                  </div>
                ))}
              </CardContent></Card>
            )
          })}
        </div>
      )}

      {!yearHasData ? (
        <Card><CardContent className="py-10 text-center text-muted-foreground" data-testid="pnl-empty">אין נתונים לשנת {year}</CardContent></Card>
      ) : cmp && (
        <Card><CardContent className="p-0">
          <div className="max-h-[max(24rem,calc(100dvh-16rem))] overflow-auto" data-testid="pnl-table-wrap">
            <table className="w-max min-w-full border-separate border-spacing-0 text-sm" data-testid="pnl-table">
              <thead className="sticky top-0 z-20 bg-muted">
                <tr>
                  <th className="sticky right-0 z-30 w-48 min-w-48 bg-muted px-2 py-2 text-right font-semibold">חשבון</th>
                  {MONTH_SHORT.map((m, i) => <th key={m} className={cn('px-1 py-2 text-left font-semibold', i === selMonth && 'bg-purple-100')}>{m}</th>)}
                  <th className="px-2 py-2 text-left font-semibold">סה"כ</th>
                </tr>
              </thead>
              <tbody>
                {cmp.sections.map((s) => {
                  const open = !collapsed[s.name]
                  return (
                    <Fragment key={s.name}>
                      <tr className="bg-purple-50/60" data-testid="pnl-section">
                        <td className="sticky right-0 z-10 bg-purple-50 px-2 py-1.5 font-semibold" colSpan={1}>
                          <button type="button" className="flex cursor-pointer items-center gap-1" onClick={() => setCollapsed((c) => ({ ...c, [s.name]: open }))} aria-expanded={open}>
                            {open ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}{s.name}
                            {s.name === UNMAPPED_SECTION && <span className="ms-1 rounded bg-amber-100 px-1.5 text-xs font-normal text-amber-900">יש למפות</span>}
                          </button>
                        </td>
                        <td colSpan={13} />
                      </tr>
                      {open && s.rows.map((r) => (
                        <tr key={r.account} className="hover:bg-muted/40" data-testid="pnl-row" data-account={r.account}>
                          <td className="sticky right-0 z-10 w-48 min-w-48 max-w-48 bg-background px-2 py-1 ps-5 text-[13px] leading-snug">
                            <span className={cn(!r.inConsole && 'text-muted-foreground')}>{r.account}</span>
                            {r.estimated && <span className="ms-1 rounded bg-sky-100 px-1 text-[11px] text-sky-900" title={ESTIMATED_LABEL} data-testid="pnl-estimated">משוער</span>}
                            {r.payslipMonths?.some(Boolean) && <span className="ms-1 rounded bg-emerald-100 px-1 text-[11px] text-emerald-900" title={`${PAYSLIP_LABEL} — חודשים: ${r.payslipMonths.map((v, i) => (v ? i + 1 : null)).filter(Boolean).join(', ')}`} data-testid="pnl-payslip-badge">תלושים</span>}
                            {compare && !r.inIdit && <span className="ms-1 text-[11px] text-muted-foreground">(אין אצל עידית)</span>}
                          </td>
                          {r.cells.map((c, i) => <NumCell key={i} c={c} compare={compare} sel={i === selMonth} onClick={() => openCell(r.account, i, r, r.items[i], c)} errDot={errDotOf(r.items[i], errIds)} />)}
                          <NumCell c={r.total} compare={compare} bold onClick={() => openCell(r.account, null, null, r.items.flat(), r.total)} errDot={errDotOf(r.items.flat(), errIds)} />
                        </tr>
                      ))}
                      <tr className="border-t font-semibold" data-testid="pnl-subtotal">
                        <td className="sticky right-0 z-10 bg-muted/60 px-2 py-1">סה"כ {s.name}</td>
                        {s.cells.map((c, i) => <NumCell key={i} c={c} compare={compare} sel={i === selMonth} bold muted onClick={() => openCell(`סה"כ ${s.name}`, i, null, s.rows.flatMap((r) => r.items[i]), c)} />)}
                        <NumCell c={s.total} compare={compare} bold muted onClick={() => openCell(`סה"כ ${s.name}`, null, null, s.rows.flatMap((r) => r.items.flat()), s.total)} />
                      </tr>
                    </Fragment>
                  )
                })}
                <tr className="font-bold" data-testid="pnl-net">
                  <td className="sticky right-0 z-10 bg-purple-100 px-2 py-2">{view === 'cash' ? 'רווח תזרימי' : 'רווח (הפסד) נקי'}</td>
                  {cmp.net.map((c, i) => <NumCell key={i} c={c} compare={compare} sel={i === selMonth} bold net />)}
                  <NumCell c={cmp.totals.net} compare={compare} bold net />
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent></Card>
      )}

      {slipsOpen && view === 'accrual' && <PayslipsTable slips={slipsYear} all={(payrollQ.data ?? []).filter((p) => p.work_month.startsWith(String(year)))} />}

      <DrillDialog drill={drill} onClose={() => setDrill(null)} />
      <MappingDialog open={mapOpen} onClose={() => setMapOpen(false)} rows={data.mapQ.data ?? []}
        unmapped={cmp?.sections.find((s) => s.name === UNMAPPED_SECTION)?.rows.map((r) => r.account) ?? []}
        onSaved={() => qc.invalidateQueries({ queryKey: PNL_KEYS.map })} />
    </div>
  )
}

/** Repair 81: the cell's documents with an open "בדיקת הזנות" error → a small dot linking to the section (month of the newest such doc) */
function errDotOf(items: PnlItem[] | undefined, errIds: Set<string>): { n: number; ym: string } | null {
  if (!items || errIds.size === 0) return null
  const hit = items.filter((it) => it.kind === 'expense' && errIds.has(it.id))
  if (!hit.length) return null
  return { n: hit.length, ym: hit.map((h) => h.date).sort().reverse()[0].slice(0, 7) }
}
function NumCell({ c, compare, sel, bold, muted, net, onClick, errDot }: { c: CmpCell; compare: boolean; sel?: boolean; bold?: boolean; muted?: boolean; net?: boolean; onClick?: () => void; errDot?: { n: number; ym: string } | null }) {
  const flagged = compare && c.flagged
  const inner = (
    <>
      <span className={cn('tabular-nums', c.console < 0 && 'text-red-700')} dir="ltr">{fmtNum(c.console)}</span>
      {flagged && <span className="mt-0.5 mr-auto block w-fit rounded bg-amber-200/70 px-1 text-[10.5px] font-normal leading-tight text-amber-900 tabular-nums" title={`אצל עידית: ${fmtNum(c.idit ?? 0)}`} data-testid="pnl-idit-badge" dir="ltr">{fmtNum(c.idit ?? 0)}</span>}
    </>
  )
  return (
    <td className={cn('relative px-1 py-1 text-left align-top text-[13px]', bold && 'font-semibold', muted && 'bg-muted/30', net && 'bg-purple-50', sel && 'bg-purple-50/70', flagged && 'bg-amber-100/70')}
      data-testid="pnl-cell" data-flagged={flagged ? '1' : '0'}>
      {onClick ? <button type="button" className="w-full cursor-pointer text-left hover:underline" onClick={onClick}>{inner}</button> : inner}
      {errDot && (
        <Link to={`/cashflow?tab=recon&rm=${errDot.ym}&ec=1`} className="absolute right-0.5 top-0.5 block size-2 rounded-full bg-red-600 ring-1 ring-white"
          title={`${errDot.n} מסמכים עם שגיאה בבדיקת הזנות — פתח`} aria-label={`${errDot.n} מסמכים עם שגיאה בבדיקת הזנות`} data-testid="pnl-entry-error" />
      )}
    </td>
  )
}

function DrillDialog({ drill, onClose }: { drill: Drill | null; onClose: () => void }) {
  const items = [...(drill?.items ?? [])].sort((a, b) => a.date.localeCompare(b.date))
  const total = items.reduce((s, i) => s + i.amount, 0)
  return (
    <Dialog open={!!drill} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl" dir="rtl" data-testid="pnl-drill">
        <DialogHeader>
          <DialogTitle>{drill?.title}</DialogTitle>
          <DialogDescription>{drill?.sub}{drill?.estimated ? ` · ${ESTIMATED_LABEL}` : ''}</DialogDescription>
        </DialogHeader>
        {drill?.cell && drill.cell.idit !== null && (
          <p className={cn('rounded px-2 py-1 text-sm', drill.cell.flagged ? 'bg-amber-50' : 'bg-muted/50')} data-testid="pnl-drill-cmp">
            קונסול {fmtIls(drill.cell.console)} · עידית {fmtIls(drill.cell.idit)} · פער <span dir="ltr">{fmtIls(drill.cell.diff)}</span>
          </p>
        )}
        {!!drill?.reasons.length && (
          <div className="space-y-1" data-testid="pnl-drill-reasons">
            <div className="text-sm font-semibold">סיבה אפשרית לפער</div>
            <ul className="list-disc space-y-0.5 ps-5 text-sm">
              {drill.reasons.map((r, i) => <li key={i} data-kind={r.kind}>{r.text}{r.link && <> · <a className="text-purple-700 underline" href={r.link} data-testid="pnl-reason-link">פתח בהתאמת הוצאות</a></>}</li>)}
            </ul>
          </div>
        )}
        {items.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground" data-testid="pnl-drill-empty">אין מסמכים בקונסול לתא הזה</p> : (
          <table className="w-full text-sm" data-testid="pnl-drill-table">
            <thead><tr className="border-b text-right text-muted-foreground"><th className="py-1">תאריך</th><th>שם</th><th>פרטים</th><th className="text-left">סכום</th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={`${i.kind}:${i.id}`} className="border-b last:border-0" data-testid="pnl-drill-line">
                  <td className="py-1 whitespace-nowrap">{dmy(i.date)}</td><td>{i.label}</td><td className="text-muted-foreground">{i.detail}</td>
                  <td className="text-left tabular-nums" dir="ltr">{fmtIls(i.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="font-semibold"><td className="py-1" colSpan={3}>סה"כ ({items.length})</td><td className="text-left tabular-nums" dir="ltr">{fmtIls(total)}</td></tr></tfoot>
          </table>
        )}
      </DialogContent>
    </Dialog>
  )
}

function MappingDialog({ open, onClose, rows, unmapped, onSaved }: { open: boolean; onClose: () => void; rows: { account: string; section: string; source: string }[]; unmapped: string[]; onSaved: () => void }) {
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const sections = [...new Set([...KNOWN_SECTIONS, ...rows.map((r) => r.section)])]
  const all = [...unmapped.filter((a) => !rows.some((r) => r.account === a)).map((account) => ({ account, section: '', source: 'new' })), ...rows]
  const save = async () => {
    setSaving(true); setErr(null)
    try {
      for (const [account, section] of Object.entries(edits)) if (section.trim()) await saveAccountSection(account, section)
      setEdits({}); onSaved(); onClose()
    } catch (e) { setErr(e instanceof Error ? e.message : 'שגיאה בשמירה') }
    setSaving(false)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setEdits({}); onClose() } }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl" dir="rtl" data-testid="pnl-map-dialog">
        <DialogHeader><DialogTitle>מיפוי חשבונות לסעיפים</DialogTitle><DialogDescription>לכל תגית בפייפרלס / חשבון אצל עידית — הסעיף בדוח. נטען מהדוח של עידית; אפשר לשנות.</DialogDescription></DialogHeader>
        <table className="w-full text-sm">
          <thead><tr className="border-b text-right text-muted-foreground"><th className="py-1">חשבון</th><th>סעיף</th></tr></thead>
          <tbody>
            {all.map((r) => (
              <tr key={r.account} className="border-b last:border-0" data-testid="pnl-map-row">
                <td className="py-1">{r.account}{r.source === 'new' && <span className="ms-1 rounded bg-amber-100 px-1 text-[11px] text-amber-900">לא ממופה</span>}</td>
                <td>
                  <select className="h-8 w-full rounded-md border bg-background px-2 text-sm" value={edits[r.account] ?? r.section} onChange={(e) => setEdits((x) => ({ ...x, [r.account]: e.target.value }))} data-testid="pnl-map-select">
                    {!r.section && <option value="">— בחר סעיף —</option>}
                    {sections.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {err && <p className="text-sm text-destructive">{err}</p>}
        <div className="flex justify-start gap-2">
          <Button onClick={save} disabled={saving || !Object.keys(edits).length} data-testid="pnl-map-save">{saving && <Loader2 className="size-4 animate-spin" />} שמור</Button>
          <Button variant="outline" onClick={() => { setEdits({}); onClose() }}>ביטול</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// Repair 80: the payslips of the year — per month × employee: gross, net paid, employer costs (current version; a
// replaced version is counted in "גרסאות")
function PayslipsTable({ slips, all }: { slips: PayrollMonth[]; all: PayrollMonth[] }) {
  const rows = [...slips].sort((a, b) => a.work_month.localeCompare(b.work_month) || a.display_name.localeCompare(b.display_name, 'he'))
  const versions = (p: PayrollMonth) => all.filter((x) => x.employee_key === p.employee_key && x.work_month === p.work_month && x.status === 'ok').length
  const ILS2 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' })
  const f = (ag: number) => ILS2.format(ag / 100)
  return (
    <Card><CardContent className="overflow-x-auto py-3">
      <table className="w-full min-w-[56rem] text-sm" data-testid="pnl-slips-table">
        <thead><tr className="border-b text-right text-muted-foreground">
          <th className="py-1">חודש</th><th>עובד/ת</th><th className="text-left">ברוטו</th><th className="text-left">ניכויים</th><th className="text-left">נטו לתשלום</th>
          <th className="text-left">ב"ל מעסיק</th><th className="text-left">פנסיה מעסיק</th><th className="text-left">פיצויים</th><th className="text-left">השתלמות / אחר</th><th className="text-left">עלות מעסיק</th><th>התקבל</th>
        </tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className="border-b last:border-0" data-testid="pnl-slip-row">
              <td className="py-1 tabular-nums">{p.work_month.slice(5, 7)}/{p.work_month.slice(0, 4)}</td>
              <td>{p.display_name}{p.final_payslip && <span className="ms-1 rounded bg-muted px-1 text-[11px]">תלוש אחרון</span>}{versions(p) > 1 && <span className="ms-1 text-[11px] text-muted-foreground" title="התקבל תלוש מתוקן — מוצג האחרון">({versions(p)} גרסאות)</span>}</td>
              {[p.gross, p.deductions, p.net, p.employer_bl, p.employer_pension, p.employer_severance, p.employer_study_fund + p.employer_other, p.gross + p.employer_bl + employerRelated(p)].map((v, i) => <td key={i} className="text-left tabular-nums" dir="ltr">{f(v)}</td>)}
              <td className="whitespace-nowrap text-xs text-muted-foreground">{new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem' }).format(new Date(p.received_at))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </CardContent></Card>
  )
}
