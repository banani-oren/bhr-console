// Repair 80 C — the first-run report on REAL data (READ-ONLY; prints to the terminal only, writes nothing):
// per month × employee gross / net / employer costs (current payslips), the P&L payroll lines console vs עידית BEFORE
// (bank estimate) and AFTER (payslips), the files that could not be parsed, and the cash-flow parity (only the salary rows
// of months with a payslip may change). Run: node scripts/r80/report.mjs
import { loadLibs } from '../r78/bundle.mjs'
import { loadReal as loadPnl } from '../r78/data.mjs'
import { svc } from './lib.mjs'

const year = 2026, upto = 10
const L = await loadLibs(['pnl', 'payroll', 'cashflow'])
const toAg = (v) => Math.round(Number(v) * 100)
const sh = (a) => (a / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }

const pm = must(await svc.from('payroll_months').select('id, employee_key, profile_id, employee_name, work_month, status, error, gross, deductions, net, employer_bl, employer_pension, employer_severance, employer_study_fund, employer_other, final_payslip, received_at, is_current, profiles(full_name)').order('work_month'))
  .map((r) => ({ ...r, display_name: r.profiles?.full_name || r.employee_name, gross: toAg(r.gross), deductions: toAg(r.deductions), net: toAg(r.net), employer_bl: toAg(r.employer_bl), employer_pension: toAg(r.employer_pension), employer_severance: toAg(r.employer_severance), employer_study_fund: toAg(r.employer_study_fund), employer_other: toAg(r.employer_other) }))
const cur = pm.filter((p) => p.is_current)
const related = (p) => p.employer_pension + p.employer_severance + p.employer_study_fund + p.employer_other

console.log('\n== C1 · payslips per month × employee (current version) ==')
console.table(cur.map((p) => ({ חודש: p.work_month.slice(0, 7), עובד: p.display_name, ברוטו: sh(p.gross), ניכויים: sh(p.deductions), נטו: sh(p.net), 'ב"ל מעסיק': sh(p.employer_bl), 'פנסיה מעסיק': sh(p.employer_pension), פיצויים: sh(p.employer_severance), 'השתלמות+אחר': sh(p.employer_study_fund + p.employer_other), סופי: p.final_payslip ? 'כן' : '', גרסאות: pm.filter((x) => x.employee_key === p.employee_key && x.work_month === p.work_month && x.status === 'ok').length })))

const D = await loadPnl(year)
const iditAccounts = (D.idit ?? []).filter((l) => l.kind === 'line').map((l) => l.account)
const base = { year, income: D.income, expenses: D.expenses, movements: D.movements, map: D.map, iditAccounts }
const slips = cur.filter((p) => p.work_month.startsWith(String(year))).map((p) => ({ id: p.id, employee: p.display_name, work_month: p.work_month, gross: p.gross, employerBl: p.employer_bl, employerRelated: related(p) }))
const before = L.compareWithIdit(L.buildConsolePnl(base), D.idit)
const after = L.compareWithIdit(L.buildConsolePnl({ ...base, payslips: slips }), D.idit)
const ACC = ['שכר עבודה', 'נלוות לשכר עבודה', 'ביטוח לאומי מעביד']
const row = (cmp, a) => cmp.sections.flatMap((s) => s.rows).find((r) => r.account === a)
console.log(`\n== C2 · P&L payroll lines vs עידית (report ${D.rep?.as_of}) — before = bank estimate, after = payslips ==`)
for (const a of ACC) {
  const b = row(before, a), f = row(after, a)
  const t = []
  for (let m = 0; m <= upto; m++) t.push({ חודש: m + 1, עידית: sh(f.cells[m].idit ?? 0), 'קונסול לפני': sh(b.cells[m].console), 'פער לפני': sh(b.cells[m].diff), 'קונסול אחרי': sh(f.cells[m].console), 'פער אחרי': sh(f.cells[m].diff), מקור: f.payslipMonths?.[m] ? 'תלושים' : 'משוער' })
  const yb = L.ytd(b.cells, upto), ya = L.ytd(f.cells, upto)
  t.push({ חודש: 'YTD', עידית: sh(ya.idit ?? 0), 'קונסול לפני': sh(yb.console), 'פער לפני': sh(yb.diff), 'קונסול אחרי': sh(ya.console), 'פער אחרי': sh(ya.diff), מקור: '' })
  console.log(`\n${a}`); console.table(t)
}
const tot = (cmp) => ACC.reduce((s, a) => s + L.ytd(row(cmp, a).cells, upto).diff, 0)
console.log(`payroll YTD difference (3 lines): before ₪${sh(tot(before))} → after ₪${sh(tot(after))}`)
const nb = L.ytd(before.net, upto), na = L.ytd(after.net, upto)
console.log(`net profit YTD: console before ₪${sh(nb.console)} · after ₪${sh(na.console)} · עידית ₪${sh(na.idit ?? 0)}`)
// regression: every non-payroll account is identical before / after
let same = true
for (const s of before.sections) for (const r of s.rows) if (!ACC.includes(r.account)) { const r2 = row(after, r.account); if (JSON.stringify(r.cells) !== JSON.stringify(r2?.cells)) { same = false; console.log('CHANGED', r.account) } }
console.log('non-payroll accounts unchanged:', same)

console.log('\n== C3 · files that could not be parsed / payslips not taken ==')
const bad = must(await svc.from('payroll_sources').select('subject, attachment_name, received_at, kind, status, error').in('status', ['error', 'partial']))
for (const s of bad) console.log(`${s.received_at.slice(0, 10)} · "${s.subject}" · ${s.attachment_name} · ${s.error}`)
for (const p of pm.filter((x) => x.status === 'mismatch')) console.log(`mismatch: ${p.display_name} ${p.work_month.slice(0, 7)} — ${p.error}`)
const counts = must(await svc.from('payroll_sources').select('kind, status'))
console.log('sources:', JSON.stringify(counts.reduce((a, s) => { const k = `${s.kind}/${s.status}`; a[k] = (a[k] ?? 0) + 1; return a }, {})))
console.log('missing payslips:', JSON.stringify(L.missingPayslips(cur.map((p) => ({ employee: p.display_name, work_month: p.work_month })))))

// ── cash flow: the same real input with and without the payslips ──
const { C, loadReal } = await import('../r77/engine.mjs')
const d = await loadReal()
const N = C.clampRecover(d.settings.recover_months ?? 6), H = C.planHorizon(N)
const input = { today: d.today, settings: d.settings, expenses: d.expenses, balances: d.balances, events: d.events, deals: d.deals, clients: d.clients, bonuses: d.bonuses,
  includePrivate: true, includeOverdue: d.settings.include_overdue_in_current_month, includePlanned: d.settings.include_planned_not_invoiced, serviceNames: d.serviceNames, hours: d.hours, cards: d.cards, horizon: H }
const ps = L.salaryPayslips(d.expenses, pm)
const r0 = C.buildCashflow(input), r1 = C.buildCashflow({ ...input, payslips: ps })
console.log('\n== C4 · cash flow ==')
console.log('salary overrides:', JSON.stringify(ps.map((x) => ({ row: d.expenses.find((e) => e.id === x.expenseId)?.name, pay: x.payYm, work: x.workMonth.slice(0, 7), net: sh(x.net), final: x.final }))))
for (const e of d.expenses.filter((x) => x.category === 'payroll')) { const lp = L.lastPayslipOf(e, pm); if (lp) console.log(`${e.name}: תלוש אחרון ₪${sh(lp.net)} נטו (${lp.workMonth.slice(5, 7)}/${lp.workMonth.slice(0, 4)})${lp.final ? ' · סופי' : ''}`) }
const salaryIds = new Set(ps.map((x) => x.expenseId))
let diffs = 0
for (let i = 0; i < r0.months.length; i++) {
  const a = r0.months[i], b = r1.months[i]
  const strip = (m) => m.out.filter((l) => !(l.kind === 'expense' && salaryIds.has(l.itemKey)) && !l.id.startsWith('bonus:'))
  if (JSON.stringify(strip(a)) !== JSON.stringify(strip(b)) || JSON.stringify(a.invoiced) !== JSON.stringify(b.invoiced)) { diffs++; console.log('OTHER LINES CHANGED in', a.key) }
  if (a.outflow !== b.outflow) console.log(`${a.key}: outflow ₪${sh(a.outflow)} → ₪${sh(b.outflow)} · closing ₪${sh(a.closing)} → ₪${sh(b.closing)}`)
}
console.log('cash flow: other lines identical in every month:', diffs === 0)
