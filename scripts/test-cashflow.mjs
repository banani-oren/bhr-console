#!/usr/bin/env node
// Repair 62 — unit tests of the cash-flow engine (src/lib/cashflow.ts). `npm run test:cashflow`. Synthetic data only.
// Covers: occurrence expansion for every frequency (installments with remainder agorot, end_month, clamped day),
// VAT + מקדמות worked examples, a negative VAT month, a bonus paid in M+1 (also through the real bonus.ts engine),
// the overdue toggle, fallen / unapproved deals excluded, planned placement by terms, opening carried from a
// mid-month balance entry, and the closing chain.
import { writeFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'rolldown'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r62-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const bundle = `${tmp}/r62-cashflow.bundle.mjs`
await build({
  input: resolve(root, 'src/lib/cashflow.ts'),
  resolve: { alias: { '@': resolve(root, 'src') } },
  // billingEvents.ts imports the browser Supabase client — the engine never touches it; stub it out
  plugins: [{ name: 'stub-supabase', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }],
  platform: 'node',
  output: { file: bundle, format: 'esm' },
  logLevel: 'silent',
})
const C = await import(pathToFileURL(bundle).href + '?t=' + Date.now())

let fails = 0, passes = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) passes++; else fails++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got=${JSON.stringify(got)}\n     want=${JSON.stringify(want)}`}`)
}

const exp = (o) => ({
  id: o.id ?? 'x', name: o.name ?? 'הוצאה', category: o.category ?? 'business_fixed', amount_agorot: o.amount, includes_vat: !!o.vat,
  frequency: o.freq ?? 'monthly', day_of_month: o.day ?? 1, start_month: o.start ?? '2026-12-01', end_month: o.end ?? null,
  installments_count: o.count ?? null, review_note: o.note ?? null, active: o.active ?? true,
})
const dates = (occ) => occ.map((o) => o.date)
const amounts = (occ) => occ.map((o) => o.amount)

// ── expansion ──
check('monthly, 4 months', dates(C.expandExpense(exp({ amount: 100, day: 10 }), '2026-12', '2027-03')), ['2026-12-10', '2027-01-10', '2027-02-10', '2027-03-10'])
check('monthly with end_month 2027-01 (inclusive)', dates(C.expandExpense(exp({ amount: 100, end: '2027-01-01' }), '2026-12', '2027-06')), ['2026-12-01', '2027-01-01'])
check('monthly, day 30 → Feb 28 (clamped)', dates(C.expandExpense(exp({ amount: 100, day: 30 }), '2027-01', '2027-03')), ['2027-01-30', '2027-02-28', '2027-03-30'])
check('monthly starting before the window', dates(C.expandExpense(exp({ amount: 100, start: '2026-01-01' }), '2027-01', '2027-02')), ['2027-01-01', '2027-02-01'])
check('bimonthly from 2026-12', dates(C.expandExpense(exp({ amount: 100, freq: 'bimonthly' }), '2026-12', '2027-05')), ['2026-12-01', '2027-02-01', '2027-04-01'])
check('bimonthly, window starting off-phase', dates(C.expandExpense(exp({ amount: 100, freq: 'bimonthly' }), '2027-01', '2027-05')), ['2027-02-01', '2027-04-01'])
check('quarterly', dates(C.expandExpense(exp({ amount: 100, freq: 'quarterly', day: 5 }), '2026-12', '2027-11')), ['2026-12-05', '2027-03-05', '2027-06-05', '2027-09-05'])
check('annual (Zoom from 2027-06, day 25)', dates(C.expandExpense(exp({ amount: 52400, freq: 'annual', start: '2027-06-01', day: 25 }), '2026-12', '2028-07')), ['2027-06-25', '2028-06-25'])
check('one_time', dates(C.expandExpense(exp({ amount: 100, freq: 'one_time', start: '2027-02-01', day: 3 }), '2026-12', '2027-11')), ['2027-02-03'])
check('one_time outside the window', C.expandExpense(exp({ amount: 100, freq: 'one_time', start: '2026-10-01' }), '2026-12', '2027-11').length, 0)
const allJobs = C.expandExpense(exp({ amount: 1401800, freq: 'installments', count: 3, day: 15 }), '2026-12', '2027-11')
check('installments ×3 of ₪14,018: remainder agorot on the last', amounts(allJobs), [467266, 467266, 467268])
check('installments ×3: sum = total', allJobs.reduce((s, o) => s + o.amount, 0), 1401800)
check('installments ×3: months', dates(allJobs), ['2026-12-15', '2027-01-15', '2027-02-15'])
check('installments ×5 of ₪16,249 from 2027-01', amounts(C.expandExpense(exp({ amount: 1624900, freq: 'installments', count: 5, start: '2027-01-01', day: 7 }), '2026-12', '2027-11')), [324980, 324980, 324980, 324980, 324980])
check('installments cut by end_month', dates(C.expandExpense(exp({ amount: 300, freq: 'installments', count: 3, end: '2027-01-01' }), '2026-12', '2027-11')), ['2026-12-01', '2027-01-01'])
check('inactive → nothing', C.expandExpense(exp({ amount: 100, active: false }), '2026-12', '2027-11').length, 0)
check('monthly equivalent: annual ₪524 → ₪43.67', C.monthlyEquivalent({ amount_agorot: 52400, frequency: 'annual', installments_count: null }), 4367)
check('monthly equivalent: quarterly 300 → 100', C.monthlyEquivalent({ amount_agorot: 300, frequency: 'quarterly', installments_count: null }), 100)
check('expenseUsed: occurrence on day 1 of this month → used', C.expenseUsed(exp({ amount: 1 }), '2026-12-10'), true)
check('expenseUsed: first occurrence on the 30th → not yet used', C.expenseUsed(exp({ amount: 1, day: 30 }), '2026-12-10'), false)

// ── money helpers ──
check('gross of ₪10,000 at 18% = ₪11,800', C.grossOf(1000000, 1800), 1180000)
check('VAT inside ₪11,800 = ₪1,800', C.vatInside(1180000, 1800), 180000)
check('VAT inside a ₪118 expense = ₪18', C.vatInside(11800, 1800), 1800)

// ── amount input ──
check('parse "1,234.56" → 123456', C.parseShekelsToAgorot('1,234.56'), 123456)
check('parse "₪ 500" → 50000', C.parseShekelsToAgorot('₪ 500'), 50000)
check('parse "12.5" → 1250', C.parseShekelsToAgorot('12.5'), 1250)
check('parse "0.1" + "0.2" stays exact', C.parseShekelsToAgorot('0.1') + C.parseShekelsToAgorot('0.2'), 30)
check('parse negative refused by default', C.parseShekelsToAgorot('-5'), null)
check('parse negative allowed for a balance', C.parseShekelsToAgorot('-5', true), -500)
check('parse garbage / 3 decimals → null', [C.parseShekelsToAgorot('abc'), C.parseShekelsToAgorot('1.234'), C.parseShekelsToAgorot('')], [null, null, null])
check('agorotToInput round-trip', [C.agorotToInput(123450), C.agorotToInput(100), C.agorotToInput(-505)], ['1234.50', '1', '-5.05'])

// ── engine fixtures ──
const S = { ...C.DEFAULT_SETTINGS }
const base = (o = {}) => ({
  today: '2026-12-10', settings: S, expenses: [], balances: [], events: [], deals: [], clients: [], bonuses: [],
  includePrivate: true, includeOverdue: true, includePlanned: true, ...o,
})
const deal = (id, o = {}) => ({ id, client_id: 'c1', client_name: 'לקוח א', net_invoice_amount: 0, placement_status: 'active', needs_approval: false, approved_at: null, ...o })
const ev = (id, o) => ({ id, transaction_id: o.tx ?? 'd1', amount: o.amount, status: o.status, description: 'אירוע', invoice_number: o.inv ?? null,
  invoice_date: o.invDate ?? (o.inv ? '2026-11-01' : null), due_date: o.due ?? null, billing_date: o.billing ?? null, payment_date: o.paid ?? null })
const clients = [{ id: 'c1', name: 'לקוח א', payment_terms: 'שוטף+30' }, { id: 'c2', name: 'לקוח ב', payment_terms: null }]
const month = (r, ym) => r.months.find((m) => m.key === ym)
const out = (m, kind) => m.out.filter((l) => l.kind === kind).reduce((s, l) => s + l.amount, 0)

// VAT / מקדמות worked example: ₪10,000 net invoice due in January (→ ₪11,800 collected in January).
{
  const r = C.buildCashflow(base({ deals: [deal('d1', { net_invoice_amount: 10000 })], clients,
    events: [ev('e1', { amount: 10000, status: 'billed', inv: '9001', due: '2027-01-20' })] }))
  const jan = month(r, '2027-01'), feb = month(r, '2027-02')
  check('invoiced ₪10,000 due 20/01 → January inflow ₪11,800 (incl. VAT)', jan.invoiced.map((l) => [l.amount, l.net]), [[1180000, 1000000]])
  check('January VAT (paid 15/02) = ₪1,800', feb.out.filter((l) => l.kind === 'vat' && l.forMonth === '2027-01').map((l) => [l.amount, l.date]), [[180000, '2027-02-15']])
  check('January מקדמות (paid 15/02) = 11% × ₪10,000 = ₪1,100', feb.out.filter((l) => l.kind === 'advance' && l.forMonth === '2027-01').map((l) => [l.amount, l.date]), [[110000, '2027-02-15']])
  check('horizon = 12 months starting at the current month', [r.months.length, r.months[0].key, r.months[11].key], [12, '2026-12', '2027-11'])
}
// Input VAT: a ₪118 VAT-invoiced expense in January reduces February's VAT payment by ₪18.
{
  const r = C.buildCashflow(base({ deals: [deal('d1')], clients,
    events: [ev('e1', { amount: 10000, status: 'billed', inv: '9001', due: '2027-01-20' })],
    expenses: [exp({ id: 'x1', amount: 11800, vat: true, start: '2027-01-01', end: '2027-01-01', day: 5 })] }))
  check('VAT = ₪1,800 − ₪18 input VAT = ₪1,782', month(r, '2027-02').out.find((l) => l.id === 'vat:2027-01').amount, 178200)
}
// Negative VAT month: only a VAT expense, no collections → a refund line (negative, never hidden).
{
  const r = C.buildCashflow(base({ expenses: [exp({ id: 'x1', amount: 11800, vat: true, start: '2027-03-01', end: '2027-03-01' })] }))
  const l = month(r, '2027-04').out.find((x) => x.id === 'vat:2027-03')
  check('negative VAT month → refund line −₪18 labelled "החזר מע"מ"', [l.amount, l.label, l.flag], [-1800, 'החזר מע"מ', 'החזר'])
  check('a refund raises the closing (outflow is negative)', month(r, '2027-04').outflow < 0 || month(r, '2027-04').out.some((x) => x.amount < 0), true)
}
// Bonus: work month M → salary day of M+1.
{
  const r = C.buildCashflow(base({ bonuses: [{ employee: 'נועה', month: '2027-01', amount: 250000, forecast: true }] }))
  const feb = month(r, '2027-02')
  check('bonus of January paid 09/02 as "בונוס נועה"', feb.out.filter((l) => l.kind === 'bonus').map((l) => [l.label, l.date, l.amount]), [['בונוס נועה', '2027-02-09', 250000]])
  check('no bonus line in January', out(month(r, '2027-01'), 'bonus'), 0)
  check('bonus row appears under payroll', r.items.some((i) => i.category === 'payroll' && i.itemKey === 'bonus:נועה'), true)
}
// Bonus through the real bonus.ts engine: a deal fully paid in November → actual November bonus, paid 09/12.
{
  const be = { id: 'b1', transaction_id: 't1', service_lead: 'נועה', client_name: 'x', position_name: null, position_number: null, candidate_name: null,
    service_type: 'גיוס', net_invoice_amount: 20000, description: null, status: 'paid', amount: 20000, supplier_amount: 0, net: 20000,
    payment_date: '2026-11-20', due_date: '2026-11-20', billing_date: '2026-11-01', invoice_date: '2026-11-01', monthKey: '2026-11', kind: 'actual', overdue: false, excludedFromForecast: false }
  const tiers = [{ min: 10000, bonus: 1000 }, { min: 30000, bonus: 3000 }]
  const b = C.bonusInputs([{ full_name: 'נועה', bonus_model: { tiers } }], [be], '2026-12', '2026-11', '2027-10')
  check('bonusInputs: November actual bonus ₪1,000 from bonus.ts', b, [{ employee: 'נועה', month: '2026-11', amount: 100000, forecast: false }])
  const r = C.buildCashflow(base({ today: '2026-12-05', bonuses: b }))
  check('November bonus paid with December salary (09/12, after today 05/12)', month(r, '2026-12').out.filter((l) => l.kind === 'bonus').map((l) => [l.date, l.amount]), [['2026-12-09', 100000]])
}
// Overdue toggle.
{
  const events = [ev('e1', { amount: 1000, status: 'billed', inv: '9001', due: '2026-11-30' }), ev('e2', { amount: 2000, status: 'billed', inv: '9002', due: '2026-12-20' })]
  const on = C.buildCashflow(base({ deals: [deal('d1')], clients, events }))
  const off = C.buildCashflow(base({ deals: [deal('d1')], clients, events, includeOverdue: false }))
  check('overdue ON: December overdue row ₪1,180', month(on, '2026-12').overdue.reduce((s, l) => s + l.amount, 0), 118000)
  check('overdue OFF: December overdue row 0', month(off, '2026-12').overdue.length, 0)
  check('overdue OFF: still listed separately', off.overdueAll.map((l) => l.amount), [118000])
  check('invoiced (due ≥ today) unaffected by the toggle', [month(on, '2026-12').invoiced.length, month(off, '2026-12').invoiced.length], [1, 1])
  check('overdue moves the December closing by exactly its amount', month(on, '2026-12').closing - month(off, '2026-12').closing, 118000)
}
// Planned: approved only, never fallen; placed by terms.
{
  const deals = [deal('d1'), deal('d2', { needs_approval: true, approved_at: null }), deal('d3', { placement_status: 'not_completed' }), deal('d4', { client_id: 'c2', client_name: 'לקוח ב' })]
  const events = [
    ev('p1', { tx: 'd1', amount: 5000, status: 'pending', billing: '2027-01-10' }),
    ev('p2', { tx: 'd2', amount: 7000, status: 'pending', billing: '2027-01-10' }),
    ev('p3', { tx: 'd3', amount: 9000, status: 'to_bill', billing: '2026-12-01' }),
    ev('p4', { tx: 'd4', amount: 3000, status: 'to_bill', billing: '2026-11-15' }),
  ]
  const r = C.buildCashflow(base({ deals, clients, events }))
  const planned = r.months.flatMap((m) => m.planned.map((l) => [m.key, l.id, l.date, l.amount]))
  check('planned: approved shotef+30 → billing 10/01 → due 02/03; unapproved + fallen excluded; no terms → today, flagged',
    planned, [['2026-12', 'planned:p4', '2026-12-10', 354000], ['2027-03', 'planned:p1', '2027-03-02', 590000]])
  check('missing terms are flagged', r.months[0].planned[0].flag?.startsWith('ללא תנאי תשלום'), true)
  const offR = C.buildCashflow(base({ deals, clients, events, includePlanned: false }))
  check('planned toggle OFF → no planned rows', offR.months.reduce((s, m) => s + m.planned.length, 0), 0)
  const fallenRem = C.buildCashflow(base({ deals: [deal('d9', { net_invoice_amount: 1000, placement_status: 'not_completed' }), deal('d8', { net_invoice_amount: 500 })], clients }))
  check('remainders: fallen deal none, an approved deal listed unplaced (₪500 + VAT)', fallenRem.unplaced.map((l) => [l.id, l.amount]), [['rem:d8', 59000]])
}
// Opening carried from a mid-month entry + closing chain.
{
  const r = C.buildCashflow(base({
    today: '2026-12-20',
    balances: [{ id: 'b0', as_of: '2026-11-01', amount_agorot: 999, note: null }, { id: 'b1', as_of: '2026-12-08', amount_agorot: 5000000, note: null }],
    deals: [deal('d1')], clients,
    events: [ev('e1', { amount: 1000, status: 'paid', inv: '1', paid: '2026-12-12' }), ev('e0', { amount: 4000, status: 'paid', inv: '2', paid: '2026-12-05' })],
    expenses: [exp({ id: 'a', amount: 30000, day: 10 }), exp({ id: 'b', amount: 20000, day: 1 }), exp({ id: 'c', amount: 10000, day: 25 })],
  }))
  // after 08/12 up to 20/12: + ₪1,180 collected (12/12) − ₪300 (10/12) − November taxes paid 15/12 (no November collections → 0)
  check('latest entry (08/12) is the anchor', r.balance.id, 'b1')
  check('carried lines: collection 12/12, expense 10/12, taxes 15/12', r.carried.map((l) => [l.date, l.amount]), [['2026-12-10', -30000], ['2026-12-12', 118000], ['2026-12-15', -0], ['2026-12-15', -0]])
  check('opening = ₪50,000 + ₪1,180 − ₪300 = ₪50,880', r.months[0].opening, 5088000)
  check('December outflows = only after today (the 25th)', month(r, '2026-12').out.filter((l) => l.kind === 'expense').map((l) => l.date), ['2026-12-25'])
  let chain = true
  for (let k = 1; k < r.months.length; k++) if (r.months[k].opening !== r.months[k - 1].closing) chain = false
  check('closing chain: opening(k) = closing(k−1) for all 12 months', chain, true)
  const m0 = r.months[0]
  check('closing = opening + inflow − outflow', m0.closing, m0.opening + m0.inflow - m0.outflow)
}
// No balance → 0 + notice; negative + low balance flags.
{
  const r = C.buildCashflow(base({ expenses: [exp({ id: 'a', amount: 100000, day: 20 })] }))
  check('no balance → opening 0 and noBalance', [r.noBalance, r.months[0].opening], [true, 0])
  check('negative closing flagged', [r.months[0].closing, r.months[0].negative], [-100000, true])
  check('low balance: closing < next month outflows', r.months[0].lowBalance, true)
}
// Private toggle.
{
  const expenses = [exp({ id: 'p', amount: 630000, category: 'private', day: 20 }), exp({ id: 'b', amount: 1000, day: 20 })]
  const a = C.buildCashflow(base({ expenses }))
  const b = C.buildCashflow(base({ expenses, includePrivate: false }))
  check('private toggle removes exactly the private rows', a.months[1].outflow - b.months[1].outflow, 630000)
}

console.log(`\n${passes} passed, ${fails} failed`)
if (fails) process.exit(1)
