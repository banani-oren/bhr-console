#!/usr/bin/env node
// Repair 77 — unit tests of the computed tax rows (src/lib/taxRows.ts + CfResult.taxes in src/lib/cashflow.ts).
// `npm run test:tax-rows`. Synthetic data only. Covers: the breakdown equals the engine's vat:/advance: lines (one source),
// the worked example (₪11,800 → מע"מ ₪1,800 / מקדמות ₪1,100, input VAT ₪18 → net ₪1,782), a deactivated manual
// "מס הכנסה" row adds nothing (no double count), the computed rows never enter the expense totals, the card move
// (card + bank date; inside an imported settlement), the row position in the list and the labels follow the rates.
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'rolldown'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r77-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const bundle = `${tmp}/r77-taxrows.bundle.mjs`
const entry = resolve(root, 'src/lib/__r77_test_entry.ts')
writeFileSync(entry, "export * from './cashflow'\nexport * from './taxRows'\n")
const stubPlugin = { name: 'stub-supabase', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try {
  await build({ input: entry, resolve: { alias: { '@': resolve(root, 'src') } }, plugins: [stubPlugin], platform: 'node', output: { file: bundle, format: 'esm' }, logLevel: 'silent' })
} finally { unlinkSync(entry) }
const C = await import(pathToFileURL(bundle).href + '?t=' + Date.now())

let fails = 0, passes = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) passes++; else fails++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got=${JSON.stringify(got)}\n     want=${JSON.stringify(want)}`}`)
}
const exp = (o) => ({
  id: o.id, name: o.name ?? 'הוצאה', category: o.category ?? 'business_fixed', amount_agorot: o.amount, includes_vat: !!o.vat,
  frequency: 'monthly', day_of_month: o.day ?? 1, start_month: '2026-10-01', end_month: null, installments_count: null,
  review_note: null, active: o.active ?? true, payment_method: o.card ? 'card' : 'bank', card_ref: o.card ?? null, match_pattern: o.pattern ?? null,
})
const S = { ...C.DEFAULT_SETTINGS }
const deal = { id: 'd1', client_id: 'c1', client_name: 'לקוח', net_invoice_amount: 0, placement_status: 'active', needs_approval: false, approved_at: null }
const ev = (id, amount, paid) => ({ id, transaction_id: 'd1', amount, status: 'paid', description: null, invoice_number: 'B1', invoice_date: paid, due_date: paid, billing_date: null, payment_date: paid })
const base = (o = {}) => ({
  today: '2026-12-16', settings: S, expenses: [], balances: [{ id: 'b', as_of: '2026-12-01', amount_agorot: 0, note: null }],
  events: [ev('e1', 10000, '2026-11-05')], deals: [deal], clients: [{ id: 'c1', name: 'לקוח', payment_terms: 'שוטף+30' }], bonuses: [],
  includePrivate: true, includeOverdue: true, includePlanned: true, ...o,
})

// ── worked example: ₪10,000 before VAT collected in November → paid 15/12 ──
const r1 = C.buildCashflow(base({ expenses: [exp({ id: 'v', amount: 11800, vat: true, day: 3 })] }))
const nov = (k) => r1.taxes.find((t) => t.kind === k && t.forMonth === '2026-11')
check('Nov: collected incl. VAT ₪11,800 / before ₪10,000', [nov('vat').collectedGross, nov('vat').before], [1180000, 1000000])
check('Nov VAT: gross 18% = ₪1,800, input VAT of a ₪118 expense = ₪18, net ₪1,782', [nov('vat').gross, nov('vat').inputVat, nov('vat').net], [180000, 1800, 178200])
check('Nov מקדמות: 11% = ₪1,100 (no input VAT)', [nov('advance').gross, nov('advance').inputVat, nov('advance').net, nov('advance').rateBp], [110000, 0, 110000, 1100])
check('Nov: paid on the tax day of December, from the bank', [nov('vat').payDate, nov('vat').card, nov('vat').bankDate], ['2026-12-15', null, null])
check('Nov source = actual collection', nov('vat').source, 'גבייה בפועל')

// ── one source: every breakdown row = its engine line (carried or in a month) ──
const lineOf = (r, id) => [...r.carried.map((l) => ({ ...l, amount: -l.amount })), ...r.months.flatMap((m) => m.out)].find((l) => l.id === id)
const mismatches = r1.taxes.filter((t) => {
  const l = lineOf(r1, `${t.kind}:${t.forMonth}`)
  return l ? l.amount !== t.net || l.date !== t.payDate : t.payDate > '2026-12-01' && t.payDate.slice(0, 7) <= r1.months[11].key
})
check('every tax row net = the engine vat:/advance: line amount + date', mismatches.map((t) => t.kind + t.forMonth), [])
check('taxes cover work months Nov 2026 … Oct 2027 (paid Dec … Nov)', [r1.taxes[0].forMonth, r1.taxes.at(-1).forMonth, r1.taxes.length], ['2026-11', '2027-10', 24])

// ── no double count: a deactivated manual "מס הכנסה" row adds nothing; an active one adds itself only ──
const manual = (active) => exp({ id: 'mh', name: 'מס הכנסה', category: 'taxes', amount: 900000, day: 15, active })
const taxesOut = (r, ym) => r.months.find((m) => m.key === ym).out.filter((l) => l.category === 'taxes').reduce((s, l) => s + l.amount, 0)
const rOff = C.buildCashflow(base({ expenses: [manual(false)] }))
const rOn = C.buildCashflow(base({ expenses: [manual(true)] }))
const jan = (r) => r.taxes.filter((t) => t.payDate.slice(0, 7) === '2027-01').reduce((s, t) => s + t.net, 0)
check('January taxes with the manual row inactive = computed VAT + מקדמות only', taxesOut(rOff, '2027-01'), jan(rOff))
check('January taxes with it active = computed + ₪9,000 (the double count R77 removes)', taxesOut(rOn, '2027-01') - jan(rOn), 900000)
check('inactive manual row: no expense line at all', rOff.months.flatMap((m) => m.out).filter((l) => l.itemKey === 'mh').length, 0)
check('the computed breakdown does not depend on the manual row', JSON.stringify(rOff.taxes) === JSON.stringify(rOn.taxes), true)

// ── the computed rows never enter the expense totals ──
const exps = [exp({ id: 'a', category: 'payroll', amount: 500000 }), manual(true), exp({ id: 'bl', name: 'ביטוח לאומי', category: 'taxes', amount: 791300 }), exp({ id: 's', category: 'subscriptions', amount: 10000 })]
const list = C.expenseListWithTaxes(exps, 'all')
check('list: the two computed rows at the TOP of מסים', list.map((i) => (i.type === 'tax' ? 'tax:' + i.kind : i.expense.id)), ['a', 'tax:vat', 'tax:advance', 'mh', 'bl', 's'])
check('list: expense rows unchanged (totals are sums of these only)', list.filter((i) => i.type === 'expense').map((i) => i.expense.id), exps.map((e) => e.id))
check('list: tax items carry no amount / expense', list.filter((i) => i.type === 'tax').map((i) => Object.keys(i).sort().join(',')), ['kind,type', 'kind,type'])
check('list: filter מסים → computed rows first', C.expenseListWithTaxes(exps.filter((e) => e.category === 'taxes'), 'taxes').map((i) => i.type === 'tax' ? i.kind : i.expense.id), ['vat', 'advance', 'mh', 'bl'])
check('list: filter שכר → no computed rows', C.expenseListWithTaxes([exps[0]], 'payroll').some((i) => i.type === 'tax'), false)
check('list: no manual tax row → inserted where מסים would be', C.expenseListWithTaxes([exps[0], exps[3]], 'all').map((i) => i.type === 'tax' ? i.kind : i.expense.id), ['a', 'vat', 'advance', 's'])
check('list: empty + all → just the two computed rows', C.expenseListWithTaxes([], 'all').map((i) => i.type), ['tax', 'tax'])

// ── the rows: current month (Dec, from November) + the next two; labels follow the rates ──
const rows = C.computedTaxRows(r1, S)
check('rows: VAT then advance', rows.map((r) => r.kind), ['vat', 'advance'])
check('rows: labels', rows.map((r) => r.label), ['מע״מ — 18% מההכנסה בפועל', 'מקדמות מס הכנסה — 11% מההכנסה בפועל'])
check('rows: current = paid in December (work month November)', [rows[0].current.forMonth, rows[0].current.gross, rows[1].current.net], ['2026-11', 180000, 110000])
check('rows: upcoming = January + February', rows[0].upcoming.map((r) => r.payDate), ['2027-01-15', '2027-02-15'])
check('rows: rates 18 / 11.5 → label 11.5%', C.computedTaxRows(r1, { vat_rate_bp: 1800, advance_tax_rate_bp: 1150 })[1].label, 'מקדמות מס הכנסה — 11.5% מההכנסה בפועל')
check('rows: no taxes → current null, nothing upcoming', (() => { const x = C.computedTaxRows({ today: '2026-12-16', taxes: [] }, S)[0]; return [x.current, x.upcoming.length] })(), [null, 0])

// ── card: settings.tax_card_ref → card + bank date; inside an imported settlement → flagged, line consumed ──
const cards = { schedules: [{ card: 'cal:0001', label: 'כאל 0001', day: 2, lagDays: 5 }], settlements: [] }
const rc = C.buildCashflow(base({ settings: { ...S, tax_card_ref: 'cal:0001' }, cards }))
const jv = rc.taxes.find((t) => t.kind === 'vat' && t.forMonth === '2026-11')
check('card: Nov VAT (paid 15/12) leaves the bank on 02/01 by card', [jv.payDate, jv.card, jv.bankDate, jv.inSettlement], ['2026-12-15', 'cal:0001', '2027-01-02', false])
const dv = rc.taxes.find((t) => t.kind === 'vat' && t.forMonth === '2026-12')
check('card: a ₪0 VAT (no December income) stays on the bank (engine rule: amount ≤ 0)', [dv.net, dv.card], [0, null])
const set = { card: 'cal:0001', label: 'כאל 0001', charge_date: '2027-01-02', total: 999900, rows: [{ description: 'שע"מ מע"מ', amount: 180000 }, { description: 'נציבות מס הכנסה', amount: 110000 }] }
const rk = C.buildCashflow(base({ settings: { ...S, tax_card_ref: 'cal:0001' }, cards: { ...cards, settlements: [set] } }))
const nv = rk.taxes.filter((t) => t.forMonth === '2026-11')
check('card: Nov VAT + מקדמות inside the imported 02/01 settlement', nv.map((t) => [t.kind, t.bankDate, t.inSettlement]), [['vat', '2027-01-02', true], ['advance', '2027-01-02', true]])
check('card: their own lines are not added on top of the settlement', rk.months.flatMap((m) => m.out).filter((l) => l.id.startsWith('vat:2026-11') || l.id.startsWith('advance:2026-11')).length, 0)
check('card: the settlement total is the only cash line', rk.months[1].out.filter((l) => l.id.startsWith('cardsettle:')).map((l) => l.amount), [999900])

console.log(`\n${passes} passed, ${fails} failed`)
if (fails) process.exitCode = 1
