// Repair 77 — the C report, real data, read-only: month target, ייצא עוד החודש, צפי לסוף החודש, Jan–Mar 2027 tax
// outflows, the 15/12 payment vs עידית's 14/12 e-mail. usage: node scripts/r77/report.mjs <label> → out/report-<label>.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { C, loadReal, planBasis } from './engine.mjs'
const label = process.argv[2] ?? 'now'
const d = await loadReal()
const { base, target } = planBasis(C, d)
const sh = (ag) => Math.round(ag) / 100
const B0 = base.months[0]
const taxMonths = ['2027-01', '2027-02', '2027-03'].map((ym) => {
  const m = base.months.find((x) => x.key === ym)
  const t = m.out.filter((l) => l.category === 'taxes')
  const by = (p) => sh(t.filter(p).reduce((s, l) => s + l.amount, 0))
  const cardSettle = m.out.filter((l) => l.category === 'cards')
  return {
    month: ym, taxesTotal: by(() => true), vat: by((l) => l.kind === 'vat'), advance: by((l) => l.kind === 'advance'),
    manual: t.filter((l) => l.kind === 'expense').map((l) => [l.label, sh(l.amount), l.date]),
    note: cardSettle.length ? `+ ${cardSettle.length} imported card settlement(s) that may carry tax payments: ₪${sh(cardSettle.reduce((s, l) => s + l.amount, 0))}` : null,
  }
})
const nov = (k) => base.taxes.find((t) => t.kind === k && t.forMonth === '2026-11')
const v = nov('vat'), a = nov('advance')
const manual = (name) => d.expenses.filter((e) => e.active && e.name === name).map((e) => sh(Number(e.amount_agorot)))
const payment = {
  payDate: v.payDate, incomeBeforeVat: sh(v.before), source: v.source,
  vat: { gross18: sh(v.gross), inputOffset: sh(v.inputVat), net: sh(v.net), idit: 8976, card: v.card ? 'card' : 'bank', inSettlement: v.inSettlement },
  advance: { at11: sh(a.net), at10: sh(Math.round(v.before * 0.10)), idit10: 4482, idit10AtOurBase: sh(Math.round(v.before * 0.10)), iditBaseImplied: Math.round(4482 / 0.10), at11OnIditBase: Math.round(4482 / 0.10 * 0.11) },
  bl: { manual: manual('ביטוח לאומי'), idit: 7913 },
  blDeductions: { manual: manual('ניכויים ביטוח לאומי (עובדים)'), idit: 1057 },
  manualIncomeTaxActive: manual('מס הכנסה'),
}
const out = {
  label, today: d.today,
  monthTarget: sh(target.targetCashIn), monthTargetBeforeVat: sh(target.targetRevenueBeforeVat),
  outRestOfMonth: sh(B0.outflow), endOfMonth: sh(B0.closing),
  taxesJanMar2027: taxMonths, payment1512: payment,
}
console.log(JSON.stringify(out, null, 1))
mkdirSync('scripts/r77/out', { recursive: true })
writeFileSync(`scripts/r77/out/report-${label}.json`, JSON.stringify(out, null, 1))
