#!/usr/bin/env node
// Repair 62 — unit tests of the cash-flow engine (src/lib/cashflow.ts). `npm run test:cashflow`. Synthetic data only.
// Covers: occurrence expansion for every frequency (installments with remainder agorot, end_month, clamped day),
// VAT + מקדמות worked examples, a negative VAT month, a bonus paid in M+1 (also through the real bonus.ts engine),
// the overdue toggle, fallen / unapproved deals excluded, planned placement by terms, opening carried from a
// mid-month balance entry, and the closing chain.
//
// Repair 63 adds (bottom of the file): break-even ≈ fixed ÷ 0.89 by hand, the required-revenue plan (engine re-run
// proves closing ≥ 0 from the target), 3 months asks for more than 12, scenario pause / amount, quarter sums, and
// PARITY with the Repair 62 engine (taken from git, commit ea8fc39) when no Repair 63 feature is on.
import { writeFileSync, unlinkSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'rolldown'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r62-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const bundle = `${tmp}/r62-cashflow.bundle.mjs`
const r62bundle = `${tmp}/r62-engine-orig.bundle.mjs`
// one entry = the engine + the Repair 63 plan module; the Repair 62 engine itself is rebuilt from git for parity
const entry = resolve(root, 'src/lib/__r63_test_entry.ts')
const r62src = resolve(root, 'src/lib/__r62_engine.ts')
writeFileSync(entry, "export * from './cashflow'\nexport * from './cashflowPlan'\nexport * from './dashboardMoney'\nexport { buildPicture } from './statusPicture'\nexport { isOpenRecruitment, billableRemainderAgorot } from './finance'\nexport { pendingHours } from './hoursForecast'\nexport * from './financeMoney'\n")
writeFileSync(r62src, execSync('git show ea8fc39:src/lib/cashflow.ts', { cwd: root, encoding: 'utf8' }))
// billingEvents.ts imports the browser Supabase client — the engine never touches it; stub it out
const stubPlugin = { name: 'stub-supabase', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try {
  for (const [input, file] of [[entry, bundle], [r62src, r62bundle]]) {
    await build({
      input,
      resolve: { alias: { '@': resolve(root, 'src') } },
      plugins: [stubPlugin],
      platform: 'node',
      output: { file, format: 'esm' },
      logLevel: 'silent',
    })
  }
} finally { unlinkSync(entry); unlinkSync(r62src) }
const C = await import(pathToFileURL(bundle).href + '?t=' + Date.now())
const R62 = await import(pathToFileURL(r62bundle).href + '?t=' + Date.now())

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

// ═══ Repair 63 ═══════════════════════════════════════════════════════════════
// Parity: with no Repair 63 feature on, the engine output is byte-identical to the Repair 62 engine (git ea8fc39).
{
  const fixtures = {
    carried: base({
      today: '2026-12-20',
      balances: [{ id: 'b0', as_of: '2026-11-01', amount_agorot: 999, note: null }, { id: 'b1', as_of: '2026-12-08', amount_agorot: -4750000, note: null }],
      deals: [deal('d1'), deal('d8', { net_invoice_amount: 500 })], clients,
      events: [ev('e1', { amount: 1000, status: 'paid', inv: '1', paid: '2026-12-12' }), ev('e0', { amount: 4000, status: 'paid', inv: '2', paid: '2026-11-05' }),
        ev('e2', { amount: 2000, status: 'billed', inv: '3', due: '2026-11-30' }), ev('e3', { amount: 3000, status: 'billed', inv: '4', due: '2027-02-02' }),
        ev('e4', { amount: 6000, status: 'pending', billing: '2027-01-10' })],
      expenses: [exp({ id: 'a', amount: 30000, day: 10, vat: true }), exp({ id: 'b', amount: 20000, freq: 'quarterly', day: 1 }), exp({ id: 'c', amount: 900000, freq: 'installments', count: 4, day: 25 }),
        exp({ id: 'p', amount: 50000, category: 'private', day: 3 })],
      bonuses: [{ employee: 'נועה', month: '2026-11', amount: 120000, forecast: false }, { employee: 'נועה', month: '2026-12', amount: 210000, forecast: true }],
    }),
  }
  fixtures.noPrivateNoOverdue = { ...fixtures.carried, includePrivate: false, includeOverdue: false }
  fixtures.noPlanned = { ...fixtures.carried, includePlanned: false }
  fixtures.noBalance = { ...fixtures.carried, balances: [] }
  for (const [k, x] of Object.entries(fixtures)) {
    // Repair 65 adds the output key `pipeline` (empty here: no open גיוס deal); Repair 77 adds `taxes` (information
    // only); everything else must be byte-identical
    const { pipeline, taxes: _taxes, ...rest } = C.buildCashflow(x)
    check(`parity with Repair 62: ${k}`, [JSON.stringify(rest) === JSON.stringify(R62.buildCashflow(x)), pipeline], [true, []])
  }
  const h13 = C.buildCashflow({ ...fixtures.carried, horizon: 13 }), h12 = C.buildCashflow(fixtures.carried)
  // (only the last month's low-balance flag may differ: it looks at the NEXT month's outflows, unknown at horizon 12)
  const strip = (ms) => JSON.stringify(ms.map((m, i) => (i === 11 ? { ...m, lowBalance: null } : m)))
  check('horizon 13: the first 12 months are the 12-month result', strip(h13.months.slice(0, 12)) === strip(h12.months), true)
  const z = C.buildCashflow({ ...fixtures.carried, extraRevenue: {} })
  check('empty extraRevenue → same closings, empty target rows', [z.months.map((m) => m.closing).join(), z.months.every((m) => m.target.length === 0)], [h12.months.map((m) => m.closing).join(), true])
  check('applyScenario with no items = the same expenses', JSON.stringify(C.buildCashflow({ ...fixtures.carried, expenses: C.applyScenario(fixtures.carried.expenses, []) })) === JSON.stringify(h12), true)
}
// Break-even = (fixed − input VAT) ÷ (1 − 11%), worked by hand.
{
  const be = C.breakEvenRevenue([exp({ amount: 8900000 })], S, true)
  check('break-even: fixed ₪89,000, no VAT → ₪89,000 ÷ 0.89 = ₪100,000', [be.fixed, be.inputVat, be.revenue, be.factorBp], [8900000, 0, 10000000, 8900])
  const be2 = C.breakEvenRevenue([exp({ amount: 8900000 }), exp({ id: 'v', amount: 1180000, vat: true }), exp({ id: 'o', amount: 999999, freq: 'one_time' }), exp({ id: 'p', amount: 100, category: 'private' })], S, false)
  // fixed 89,000 + 11,800 = 100,800; input VAT 1,800 → 99,000 ÷ 0.89 = 111,235.955… → ₪111,235.96 (rounded up to the agora)
  check('break-even with a VAT expense (one-time and private excluded) = ₪111,235.96', [be2.fixed, be2.inputVat, be2.revenue], [10080000, 180000, 11123596])
  // engine proof: revenue = break-even every month → the closing stays flat from the 2nd month on
  const months = Array.from({ length: 12 }, (_, k) => C.addMonths('2026-12', k))
  const r = C.buildCashflow(base({ expenses: [exp({ amount: 8900000, day: 20 })], extraRevenue: Object.fromEntries(months.map((m) => [m, be.revenue])) }))
  check('engine: at break-even every month after the first is flat (Δ = 0)', r.months.slice(1).map((m) => m.closing - m.opening), Array(11).fill(0))
  check('engine: target line = ₪118,000 incl. VAT, its VAT and מקדמות paid next month', [r.months[1].target[0].amount, r.months[1].out.find((l) => l.kind === 'vat').amount, r.months[1].out.find((l) => l.kind === 'advance').amount], [11800000, 1800000, 1100000])
}
// Required-revenue plan: −₪500,000 today, ₪50,000 a month out.
{
  const input = base({ balances: [{ id: 'b', as_of: '2026-12-10', amount_agorot: -50000000, note: null }], expenses: [exp({ amount: 5000000, day: 20 })] })
  const p3 = C.requiredRevenuePlan(input, { recoverByMonth: '2027-03' })
  const T = 3
  const rerun = C.buildCashflow({ ...input, extraRevenue: p3.extra, horizon: p3.months.length })
  check('plan: an independent engine re-run reproduces the plan closings', rerun.months.map((m) => m.closing), p3.months.map((m) => m.closingWithTarget))
  check('plan: closing ≥ 0 from the target month (Mar 2027) on', rerun.months.slice(T).every((m) => m.closing >= 0), true)
  check('plan: before the target, never worse than today\'s opening', rerun.months.slice(0, T).every((m) => m.closing >= rerun.months[0].opening), true)
  check('plan: every closing ≥ its glide-path floor', rerun.months.every((m, i) => m.closing >= p3.months[i].floor), true)
  check('plan: minimal — where revenue was added the closing sits on the floor (≤ 1 agora above)', p3.months.filter((m) => m.extraNet > 0).every((m) => m.closingWithTarget - m.floor <= 1), true)
  check('plan: floors = glide path −375k, −250k, −125k, then 0', p3.months.slice(0, 5).map((m) => m.floor), [-37500000, -25000000, -12500000, 0, 0])
  check('plan: required = forecast + extra (no forecast here)', p3.months.every((m) => m.requiredNet === m.forecastNet + m.extraNet), true)
  check('plan: hypothetical revenue carries no bonus line', rerun.months.every((m) => m.out.every((l) => l.kind !== 'bonus')), true)
  const p12 = C.requiredRevenuePlan(input, { recoverByMonth: '2027-12' })
  check('plan to 12 months extends the horizon to 13', p12.months.length, 13)
  check('a 3-month target asks for more revenue per month than a 12-month one', p3.avgRequiredToTarget > p12.avgRequiredToTarget, true)
  check('…and more in its first month', p3.months[0].extraNet > p12.months[0].extraNet, true)
  // a positive balance needs nothing until outflows eat it
  const rich = C.requiredRevenuePlan(base({ balances: [{ id: 'b', as_of: '2026-12-10', amount_agorot: 100000000, note: null }], expenses: [exp({ amount: 5000000, day: 20 })] }), { recoverByMonth: '2027-03' })
  check('plan: ₪1M positive → no extra in the first month', rich.months[0].extraNet, 0)
  check('netForGross: smallest net whose gross ≥ need', [C.netForGross(118, 1800), C.netForGross(119, 1800), C.netForGross(0, 1800)], [100, 101, 0])
}
// Scenario (mirrors cashflow_apply_scenario()).
{
  const m = exp({ id: 'm', amount: 100000, day: 5 })
  const q = exp({ id: 'q', amount: 30000, freq: 'quarterly', day: 5 })
  const f = exp({ id: 'f', amount: 7000, start: '2027-04-01' })
  const occ = (es, id) => es.filter((e) => e.id === id).flatMap((e) => C.expandExpense(e, '2026-12', '2027-06')).map((o) => [o.date.slice(0, 7), o.amount])
  const paused = C.applyScenario([m], [{ id: 's', expense_id: 'm', action: 'pause', from_month: '2027-02-01', new_amount_agorot: null }])
  check('scenario pause from 02/2027 → end_month 01/2027', [paused.length, paused[0].end_month], [1, '2027-01-01'])
  check('scenario pause: occurrences only Dec + Jan', occ(paused, 'm'), [['2026-12', 100000], ['2027-01', 100000]])
  const amt = C.applyScenario([m], [{ id: 's', expense_id: 'm', action: 'amount', from_month: '2027-03-01', new_amount_agorot: 40000 }])
  check('scenario amount ₪400 from 03/2027 → split (same id)', [amt.length, amt[0].end_month, amt[1].start_month, amt[1].amount_agorot, amt[1].id], [2, '2027-02-01', '2027-03-01', 40000, 'm'])
  check('scenario amount: ₪1,000 to Feb, ₪400 from Mar', occ(amt, 'm').map((x) => x[1]), [100000, 100000, 100000, 40000, 40000, 40000, 40000])
  const qa = C.applyScenario([q], [{ id: 's', expense_id: 'q', action: 'amount', from_month: '2027-02-01', new_amount_agorot: 0 }])
  check('scenario amount on a quarterly row keeps its phase (next charge 03/2027)', occ(qa, 'q'), [['2026-12', 30000], ['2027-03', 0], ['2027-06', 0]])
  const early = C.applyScenario([f], [{ id: 's', expense_id: 'f', action: 'pause', from_month: '2027-01-01', new_amount_agorot: null }])
  check('scenario pause before the expense starts → inactive', early[0].active, false)
  const r = C.buildCashflow(base({ expenses: amt }))
  check('engine on a split expense: one item row', r.items.filter((i) => i.itemKey === 'm').length, 1)
  check('monthly saving: pause = monthly equivalent; amount = the difference', [C.scenarioMonthlySaving(m, { action: 'pause' }), C.scenarioMonthlySaving(m, { action: 'amount', new_amount_agorot: 40000 })], [100000, 60000])
  check('amount change refused for installments / one-time', [C.scenarioAmountAllowed({ frequency: 'installments' }), C.scenarioAmountAllowed({ frequency: 'one_time' }), C.scenarioAmountAllowed({ frequency: 'annual' })], [false, false, true])
}
// Quarters.
{
  const input = base({ balances: [{ id: 'b', as_of: '2026-12-10', amount_agorot: -4750000, note: null }], deals: [deal('d1')], clients,
    events: [ev('e1', { amount: 10000, status: 'billed', inv: '1', due: '2027-01-20' }), ev('e2', { amount: 20000, status: 'pending', billing: '2027-04-10' })],
    expenses: [exp({ amount: 3000000, day: 20 }), exp({ id: 'z', amount: 52400, freq: 'annual', start: '2027-06-01', day: 25 })] })
  check('next quarters from 10/12/2026 = Q1–Q4 2027', C.nextQuarters('2026-12-10'), ['2027-Q1', '2027-Q2', '2027-Q3', '2027-Q4'])
  check('horizon to the end of Q4 2027 = 13 months', C.horizonToQuarter('2026-12-10'), 13)
  check('horizon from January = 15 months', C.horizonToQuarter('2027-01-05'), 15)
  const r = C.buildCashflow({ ...input, horizon: 13 })
  const qs = C.toQuarters(r.months)
  check('quarters: Q4 2026 (partial, December) + Q1–Q4 2027', qs.map((q) => [q.key, q.months.length, q.partial]), [['2026-Q4', 1, true], ['2027-Q1', 3, false], ['2027-Q2', 3, false], ['2027-Q3', 3, false], ['2027-Q4', 3, false]])
  let ok = true
  for (const q of qs) {
    const ms = r.months.filter((m) => q.months.includes(m.key))
    if (q.inflow !== ms.reduce((s, m) => s + m.inflow, 0) || q.outflow !== ms.reduce((s, m) => s + m.outflow, 0)) ok = false
    if (q.opening !== ms[0].opening || q.closing !== ms[ms.length - 1].closing) ok = false
    if (q.closing !== q.opening + q.inflow - q.outflow) ok = false
  }
  check('quarter = Σ of its months (flows), first opening, last closing, closing = opening + in − out', ok, true)
  check('sumByQuarter of the plan rows', C.sumByQuarter(r.months.map((m) => m.key), () => 1).map((x) => x.total), [1, 3, 3, 3, 3])
  check('quarter end / label', [C.quarterEnd('2027-Q2'), C.quarterLabel('2027-Q2'), C.quarterOf('2027-06')], ['2027-06', 'Q2 2027', '2027-Q2'])
}
// History + placement average.
{
  const events = [ev('a', { amount: 6000, status: 'paid', paid: '2026-11-03' }), ev('b', { amount: 1200, status: 'paid', paid: '2026-06-30' }),
    ev('c', { amount: 2400, status: 'paid', paid: '2026-05-01' }), ev('d', { amount: 99999, status: 'paid', paid: '2026-12-01' }), ev('e', { amount: 500, status: 'billed', inv: 'x' })]
  const h = C.historicalAverages(events, '2026-12-10')
  check('history: last 6 complete months = Jun–Nov (₪7,200 ÷ 6), 12 = Dec 2025–Nov 2026 (₪9,600 ÷ 12); current month ignored', [h.avg6, h.avg12], [120000, 80000])
  const deals = [deal('g1', { service_type: 'גיוס', close_date: '2026-03-01', net_invoice_amount: 20000 }), deal('g2', { service_type: 'גיוס', close_date: '2026-11-30', net_invoice_amount: 10000 }),
    deal('g3', { service_type: 'גיוס', close_date: '2026-12-01', net_invoice_amount: 99000 }), deal('g4', { service_type: 'גיוס', close_date: '2026-10-01', net_invoice_amount: 50000, placement_status: 'not_completed' }),
    deal('h1', { service_type: 'הדרכה', close_date: '2026-10-01', net_invoice_amount: 7000 }), deal('g5', { service_type: 'גיוס', close_date: '2025-11-30', net_invoice_amount: 1 })]
  const p = C.placementAverage(deals, (d) => d.service_type, '2026-12-10')
  check('placement average: גיוס closed Dec 2025–Nov 2026, not fallen → (20,000 + 10,000) ÷ 2', [p.count, p.avg, p.from, p.to], [2, 1500000, '2025-12', '2026-11'])
}
// Repair 64: the current-month target of the persisted plan (recover_months) ties to the engine.
{
  // −₪200,000 today; ₪50,000 a month out; this month: ₪10,000 paid on 03/12, ₪5,000 due 20/12 (R_upcoming),
  // ₪3,000 overdue (due 30/11), ₪8,000 planned → due in January.
  const input = base({
    balances: [{ id: 'b', as_of: '2026-12-10', amount_agorot: -20000000, note: null }], deals: [deal('d1')], clients,
    expenses: [exp({ amount: 5000000, day: 20 })],
    events: [ev('p', { amount: 10000, status: 'paid', inv: '1', paid: '2026-12-03' }), ev('old', { amount: 7777, status: 'paid', inv: '0', paid: '2026-11-28' }),
      ev('u', { amount: 5000, status: 'billed', inv: '2', due: '2026-12-20' }), ev('l', { amount: 3000, status: 'billed', inv: '3', due: '2026-11-30' }),
      ev('f', { amount: 8000, status: 'pending', billing: '2026-12-15' })],
  })
  const N = 6
  const plan = C.requiredRevenuePlan({ ...input, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(input.today, N) })
  const t = C.currentMonthTarget(input, plan, N)
  check('recoverByMonth: N = 6 from 10/12/2026 → May 2027; N = 1 → this month', [C.recoverByMonth('2026-12-10', 6), C.recoverByMonth('2026-12-10', 1), plan.recoverBy], ['2027-05', '2026-12', '2027-05'])
  check('clampRecover: 0 / null → 6 (default), 30 → 24, 9.4 → 9', [C.clampRecover(0), C.clampRecover(null), C.clampRecover(30), C.clampRecover(9.4)], [6, 6, 24, 9])
  check('collectedSoFar = paid by payment_date in December, incl. VAT (November payment excluded)', [t.collectedSoFar, t.collectedNet], [1180000, 1000000])
  check('expectedRestOfMonth = R_upcoming incl. VAT = the engine\'s "חשבונות שהופקו" of December', [t.expectedRestOfMonth, plan.result.months[0].invoiced.reduce((s, l) => s + l.amount, 0)], [590000, 590000])
  check('targetCashIn = collected + the plan\'s December inflow (forecast incl. overdue + new revenue, incl. VAT)', t.targetCashIn, 1180000 + plan.result.months[0].inflow)
  check('the plan adds new revenue this month (overdraft)', t.extraNet > 0 && t.extraGross === C.grossOf(t.extraNet, S.vat_rate_bp), true)
  check('targetCashIn = collected + upcoming + overdue + new (each incl. VAT)', t.targetCashIn, 1180000 + 590000 + 354000 + t.extraGross)
  check('gap = target − collected − expected', t.gap, t.targetCashIn - t.collectedSoFar - t.expectedRestOfMonth)
  check('targetRevenueBeforeVat = collected net + required net of the month', t.targetRevenueBeforeVat, 1000000 + plan.months[0].requiredNet)
  // the engine's own "collected in December" (it drives the January מקדמות) equals the target
  const adv = plan.result.months[1].out.find((l) => l.id === 'advance:2026-12').amount
  check('tie: January מקדמות of the plan = 11% × (targetCashIn − VAT inside)', adv, Math.round(((t.targetCashIn - C.vatInside(t.targetCashIn, 1800)) * 1100) / 10000))
  // monotonic: a longer recovery never asks for more this month
  const tOf = (n) => C.currentMonthTarget(input, C.requiredRevenuePlan({ ...input, horizon: C.planHorizon(n) }, { recoverByMonth: C.recoverByMonth(input.today, n) }), n).targetCashIn
  const ts = [1, 6, 12, 24].map(tOf)
  check('targets for N = 1 / 6 / 12 / 24 are non-increasing (and 1 > 24)', ts.every((v, i) => i === 0 || v <= ts[i - 1]) && ts[0] > ts[3], true)
  check('planHorizon: 12 unless the decision reaches beyond', [C.planHorizon(6), C.planHorizon(12), C.planHorizon(24)], [12, 12, 24])
  // Block 3 columns: 3 months, then 3-month blocks; in time order; current column adds what already entered
  const baseR = C.buildCashflow({ ...input, horizon: 12 })
  const cols = C.planColumns(baseR, plan, t)
  check('columns: Dec, Jan, Feb, then Mar–May, Jun–Aug, Sep–Nov', cols.map((c) => c.months.join(',')), ['2026-12', '2027-01', '2027-02', '2027-03,2027-04,2027-05', '2027-06,2027-07,2027-08', '2027-09,2027-10,2027-11'])
  check('column labels', cols.map((c) => c.label), ['דצמבר 2026', 'ינואר 2027', 'פברואר 2027', 'מרץ–מאי 2027', 'יוני–אוגוסט 2027', 'ספטמבר–נובמבר 2027'])
  check('current column target = the dashboard target', cols[0].target, t.targetCashIn)
  check('closing of a block = its last month; plan closing ≥ 0 from May', [cols[3].closing, cols[3].closingPlan >= 0, cols[5].closingPlan >= 0], [baseR.months[5].closing, true, true])
  const hist = C.historicalAverages(input.events, input.today)
  const sm = C.planSummary(plan, t, hist, { count: 1, total: 1000000, avg: 1000000, from: '', to: '' }, 1800)
  check('summary: average per month = Σ (target this month + plan inflows) ÷ N', sm.perMonthGross, Math.round((t.targetCashIn + plan.result.months.slice(1, 6).reduce((s, m) => s + m.inflow, 0)) / 6))
  check('summary: recent = 6 complete months incl. VAT ÷ 6; gap = X − recent', [sm.recentGross, sm.gapGross], [Math.round(C.grossOf(777700, 1800) / 6), sm.perMonthGross - Math.round(C.grossOf(777700, 1800) / 6)])
}

// ── Repair 65 (Oren 2026-12-12): one money basis on the dashboard (incl. VAT) + "על העץ" out of the forecast ──
{
  // isOpenRecruitment: גיוס, not fallen, and (no close_date OR no candidate + no work start)
  const g = (o) => ({ service_type: 'גיוס', placement_status: 'active', close_date: '2026-11-28', candidate_name: 'דנה', work_start_date: '2027-01-01', ...o })
  check('isOpenRecruitment: filled placement (candidate + start) → false', C.isOpenRecruitment(g({})), false)
  check('isOpenRecruitment: no close_date (the Repair 49 row-6 rule) → true', C.isOpenRecruitment(g({ close_date: null })), true)
  check('isOpenRecruitment: close_date set at entry, no candidate, no start (contguard) → true', C.isOpenRecruitment(g({ candidate_name: null, work_start_date: null })), true)
  check('isOpenRecruitment: blank candidate counts as none', C.isOpenRecruitment(g({ candidate_name: '  ', work_start_date: null })), true)
  check('isOpenRecruitment: a start date alone = filled', C.isOpenRecruitment(g({ candidate_name: null })), false)
  check('isOpenRecruitment: fallen → false', C.isOpenRecruitment(g({ close_date: null, placement_status: 'not_completed' })), false)
  check('isOpenRecruitment: not גיוס → false; resolved service name wins over the text', [C.isOpenRecruitment(g({ close_date: null, service_type: 'הדרכה' })), C.isOpenRecruitment(g({ close_date: null, service_type: 'הדרכה' }), 'גיוס')], [false, true])

  // engine: open-recruitment remainder → pipeline (never summed); other remainders stay "ללא מועד"; events unchanged
  const deals = [
    deal('open', { client_name: 'contguard', service_type: 'גיוס', net_invoice_amount: 54000, close_date: '2026-11-28', position_name: 'VP' }),
    deal('filled', { service_type: 'גיוס', net_invoice_amount: 20000, close_date: '2026-10-01', candidate_name: 'דנה', work_start_date: '2026-11-01' }),
    deal('hadr', { service_type: 'הדרכה', net_invoice_amount: 4000 }),
  ]
  const events = [
    { ...ev('adv', { tx: 'open', amount: 5000, status: 'billed', inv: '10181', due: '2026-12-05' }), description: 'גיוס · מקדמה' },
    // Repair 76: an ADVANCE-style planned event (a placement event of a no-candidate deal is "על העץ" — test-no-candidate)
    { ...ev('plan', { tx: 'open', amount: 1000, status: 'pending', billing: '2027-01-10' }), description: 'מקדמה נוספת' },
    ev('f1', { tx: 'filled', amount: 6000, status: 'paid', inv: '1', paid: '2026-11-20' }),
  ]
  const input = base({ deals, events, clients, balances: [{ id: 'b', as_of: '2026-12-10', amount_agorot: -1000000, note: null }] })
  const r = C.buildCashflow(input)
  const r62 = R62.buildCashflow(input)
  check('pipeline = the open deal\'s remainder incl. VAT (54,000 − 5,000 − 1,000 = 48,000 → ₪56,640)', r.pipeline.map((l) => [l.dealId, l.net, l.amount, l.kind]), [['open', 4800000, 5664000, 'pipeline']])
  check('pipeline line: advance status from the deal\'s own events', r.pipeline[0].flag, 'מקדמה חויבה — טרם שולמה')
  check('"ללא מועד" keeps only the other remainders (filled גיוס + הדרכה)', r.unplaced.map((l) => l.dealId).sort(), ['filled', 'hadr'])
  check('before (Repair 62 engine) "ללא מועד" = after "ללא מועד" + pipeline', r62.unplaced.map((l) => l.dealId).sort(), [...r.unplaced, ...r.pipeline].map((l) => l.dealId).sort())
  check('engine parity: months / overdue / carried identical to the Repair 62 engine', JSON.stringify([r.months, r.overdueAll, r.carried, r.items]), JSON.stringify([r62.months, r62.overdueAll, r62.carried, r62.items]))
  check('the planned advance-style event of an open deal keeps its place (planned inflow)', r.months.some((m) => m.planned.some((l) => l.id === 'planned:plan')), true)
  check('the billed advance stays באיחור (its own state)', r.overdueAll.map((l) => l.id), ['overdue:adv'])
  const allIn = r.months.flatMap((m) => [...m.invoiced, ...m.overdue, ...m.planned, ...(m.target ?? [])]).map((l) => l.id)
  check('pipeline never summed: no pipeline id in any month inflow / carried / ללא מועד', [allIn.some((id) => id.startsWith('pipe:')), r.carried.some((l) => l.kind === 'pipeline'), r.unplaced.some((l) => l.kind === 'pipeline')], [false, false, false])
  const N = 6
  const plan = C.requiredRevenuePlan({ ...input, horizon: C.planHorizon(N) }, { recoverByMonth: C.recoverByMonth(input.today, N) })
  const plan62 = C.requiredRevenuePlan({ ...input, horizon: C.planHorizon(N), deals: deals.filter((d) => d.id !== 'open').concat([{ ...deals[0], net_invoice_amount: 6000 }]) }, { recoverByMonth: C.recoverByMonth(input.today, N) })
  check('target unaffected by the pipeline (same plan as if the open deal had no remainder)', [C.currentMonthTarget(input, plan, N).targetCashIn, plan.months.map((m) => m.extraNet)], [C.currentMonthTarget(input, plan62, N).targetCashIn, plan62.months.map((m) => m.extraNet)])
  const ins = C.savingsInsights({ expenses: [], result: r, events, settings: S, includePrivate: true, today: input.today, hist: C.historicalAverages(events, input.today) })
  const col = ins.find((x) => x.key === 'collections')?.lines.find((l) => l.id === 'col:unplaced')
  check('"כסף שכבר מגיע לך" → "ללא מועד" counts only real money owed (no pipeline)', col?.monthly, r.unplaced.reduce((s, l) => s + l.amount, 0))
  check('advanceStatus: none / paid / planned', [C.advanceStatus([]), C.advanceStatus([{ status: 'paid', description: 'מקדמה', billing_date: null, payment_date: '2026-11-03' }]), C.advanceStatus([{ status: 'pending', description: 'x · מקדמה', billing_date: '2027-01-02', payment_date: null }])], ['ללא מקדמה', 'מקדמה שולמה 03/11/2026', 'מקדמה מתוכננת 02/01/2027'])

  // תמונת מצב row 6 "פתוחות" uses the same predicate
  const pic = C.buildPicture({
    events: [], hours: [], clients: [], today: '2026-12-12', serviceNameById: new Map(),
    deals: deals.map((d) => ({ ...d, service_type_id: null, entry_date: null, candidate_name: d.candidate_name ?? null, position_name: d.position_name ?? null })),
  })
  check('row 6 "פתוחות" = isOpenRecruitment (contguard-shaped deal counted)', pic.row6.open.map((i) => i.dealId), ['open'])
  check('row 6: an open deal is never also "closed this month"', pic.row6.closedMonth.length, 0)
}
{
  // the VAT basis + the two dashboard cards read the same numbers
  check('VAT basis: ₪10,080 → ₪11,894.40; ₪5,000 → ₪5,900 (agorot, per line)', [C.grossOf(1008000, 1800), C.grossOf(500000, 1800)], [1189440, 590000])
  const evs = [
    { id: 'u1', transaction_id: 'd1', event_index: 1, amount: 4321.07, supplier_amount: 0, description: null, status: 'billed', billing_date: '2026-11-01', invoice_date: '2026-11-01', invoice_number: '1', due_date: '2026-12-20', payment_date: null, receipt_number: null, advance_applied: 0, cancelled_reason: null },
    { id: 'u2', transaction_id: 'd1', event_index: 2, amount: 5758.93, supplier_amount: 0, description: null, status: 'billed', billing_date: '2026-11-01', invoice_date: '2026-11-01', invoice_number: '2', due_date: '2026-12-31', payment_date: null, receipt_number: null, advance_applied: 0, cancelled_reason: null },
    { id: 'l1', transaction_id: 'd1', event_index: 3, amount: 5000, supplier_amount: 0, description: null, status: 'billed', billing_date: '2026-11-01', invoice_date: '2026-11-01', invoice_number: '3', due_date: '2026-11-30', payment_date: null, receipt_number: null, advance_applied: 0, cancelled_reason: null },
    { id: 'p1', transaction_id: 'd1', event_index: 4, amount: 50000, supplier_amount: 0, description: null, status: 'paid', billing_date: '2026-11-01', invoice_date: '2026-11-01', invoice_number: '4', due_date: '2026-11-30', payment_date: '2026-12-03', receipt_number: '9', advance_applied: 0, cancelled_reason: null },
  ]
  const d1 = { id: 'd1', client_id: 'c1', client_name: 'לקוח א', service_type: 'הדרכה', service_type_id: null, position_name: null, candidate_name: null, net_invoice_amount: 64080, close_date: null, entry_date: null, placement_status: 'active', needs_approval: false, approved_at: null }
  const pic = C.buildPicture({ events: evs, deals: [d1], hours: [], clients: [], today: '2026-12-12', serviceNameById: new Map() })
  const due = C.dueIncVat(pic, 1800)
  check('due card: בפירעון / באיחור incl. VAT, per line', [due.upcoming, due.late, due.total, due.upcomingCount, due.lateCount], [C.grossOf(432107, 1800) + C.grossOf(575893, 1800), 590000, C.grossOf(432107, 1800) + C.grossOf(575893, 1800) + 590000, 2, 1])
  const tb = C.targetBar({ targetCashIn: 20000000, collectedSoFar: 5900000 }, due)
  check('PARITY: the target bar\'s בפירעון / באיחור are the due card\'s numbers', [tb.upcoming, tb.late], [due.upcoming, due.late])
  check('target bar: gap = target − collected − בפירעון − באיחור; missing = max(0, gap)', [tb.gap, tb.missing, tb.covered], [20000000 - 5900000 - due.upcoming - due.late, 20000000 - 5900000 - due.upcoming - due.late, false])
  const tc = C.targetBar({ targetCashIn: 100, collectedSoFar: 5900000 }, due)
  check('target bar: covered → missing 0, scale = collected + parts', [tc.covered, tc.missing, tc.scale], [true, 0, 5900000 + due.upcoming + due.late])
  // the engine's lines of the same data are the same money (same events, same per-line rounding)
  const cf = C.buildCashflow(base({ today: '2026-12-12', events: evs, deals: [{ ...d1 }], clients }))
  check('cross-source: engine "חשבונות שהופקו" of the month = the card\'s בפירעון; engine overdue = the card\'s באיחור', [cf.months[0].invoiced.reduce((s, l) => s + l.amount, 0), cf.overdueAll.reduce((s, l) => s + l.amount, 0)], [due.upcoming, due.late])
  check('drill rows incl. VAT sum to the headline (grossItems)', C.grossItems(pic.row2.items, 1800).reduce((s, i) => s + i.amount, 0), due.upcoming)
}

// ── Repair 66 (Oren 2026-12-12): an advance is an independent receivable; the credit line; the latest balance ──
{
  // "מקדמה היא חלק בעסקה שאינה תלויה בהשלמת העסקה הגדולה. כשהעסקה הגדולה תושלם, נקזז את סכום המקדמה."
  const today = '2026-12-12'
  const g = (id, o) => deal(id, { service_type: 'גיוס', close_date: '2026-11-28', candidate_name: null, work_start_date: null, ...o })
  const deals = [
    g('fut', { client_name: 'עתידית', net_invoice_amount: 14000, position_name: 'QA' }),
    g('late', { client_name: 'באיחור', net_invoice_amount: 54000, position_name: 'VP' }),
    g('plan', { client_name: 'מתוכננת', net_invoice_amount: 20000, position_name: 'Dev' }),
  ]
  const events = [
    { ...ev('a1', { tx: 'fut', amount: 4200, status: 'billed', inv: '10177', due: '2027-01-14', billing: '2026-11-18' }), description: 'מקדמה' },
    { ...ev('a2', { tx: 'late', amount: 5000, status: 'billed', inv: '10181', due: '2026-11-30', billing: '2026-11-28' }), description: 'גיוס · מקדמה' },
    { ...ev('a3', { tx: 'plan', amount: 6000, status: 'to_bill', billing: '2026-12-20' }), description: 'מקדמה' },
  ]
  const r = C.buildCashflow(base({ today, events, deals, clients }))
  const ids = (ls) => ls.map((l) => l.id).sort()
  const allInflow = r.months.flatMap((m) => [...m.invoiced, ...m.overdue, ...m.planned])
  check('R66 advance billed, due in the future → בפירעון (invoiced, its due month)', r.months.find((m) => m.key === '2027-01').invoiced.map((l) => l.id), ['invoiced:a1'])
  check('R66 advance billed, past due → באיחור (overdueAll + the current month)', [ids(r.overdueAll), ids(r.months[0].overdue)], [['overdue:a2'], ['overdue:a2']])
  check('R66 planned advance of an open position → forecast (planned), never pipeline', allInflow.some((l) => l.id === 'planned:a3'), true)
  check('R66 no advance is ever a pipeline line', r.pipeline.every((l) => l.kind === 'pipeline' && l.id.startsWith('pipe:')), true)
  check('R66 בתהליך גיוס = deal total − advance (net), never the advance',
    Object.fromEntries(r.pipeline.map((l) => [l.dealId, l.net])), { fut: 980000, late: 4900000, plan: 1400000 })
  check('R66 no double count, nothing dropped: Σ(advance lines + pipeline) net = Σ deal totals',
    allInflow.filter((l) => ['a1', 'a2', 'a3'].some((x) => l.id.endsWith(':' + x))).reduce((s, l) => s + l.net, 0) + r.pipeline.reduce((s, l) => s + l.net, 0), 8800000)
  check('R66 the advance is in "כסף שכבר מגיע לך" (overdue), the pipeline is not', r.unplaced.length, 0)
  // the dashboard reads the same money: open positions do not hide their advances from בפירעון / באיחור
  const evFull = events.map((e, i) => ({ ...e, event_index: i + 1, supplier_amount: 0, receipt_number: null, advance_applied: 0, cancelled_reason: null }))
  const pic = C.buildPicture({ events: evFull, deals: deals.map((d) => ({ ...d, service_type_id: null, entry_date: '2026-11-18' })), hours: [], clients: [], today, serviceNameById: new Map() })
  const due = C.dueIncVat(pic, 1800)
  check('R66 dashboard באיחור includes the overdue advance of an open position (₪5,000 → ₪5,900)', due.late, 590000)
  check('R66 dashboard row 6 still lists the open positions', pic.row6.open.map((i) => i.dealId).sort(), ['fut', 'late', 'plan'])
}
{
  check('R66 credit line: ₪90,000 + (−₪87,269.62) = ₪2,730.38 remaining, low (< 10%)', C.creditLine(9000000, -8726962), { limit: 9000000, remaining: 273038, low: true })
  check('R66 credit line: remaining exactly 10% is not low; above is not low', [C.creditLine(9000000, -8100000).low, C.creditLine(9000000, 100000).low], [false, false])
  check('R66 credit line: no / zero / blank limit → null', [C.creditLine(null, -1), C.creditLine(0, -1), C.creditLine('', -1)], [null, null, null])
  check('R66 credit line: bigint string from PostgREST', C.creditLine('9000000', -9500000), { limit: 9000000, remaining: -500000, low: true })
  const bal = [
    { id: 'old', as_of: '2026-12-10', amount_agorot: -4750000, note: null, created_at: '2026-12-10T10:20:24Z' },
    { id: 'new', as_of: '2026-12-10', amount_agorot: -8726962, note: 'דף חשבון מזרחי', created_at: '2026-12-12T14:02:08Z' },
    { id: 'older', as_of: '2026-12-01', amount_agorot: 0, note: null, created_at: '2026-12-13T00:00:00Z' },
  ]
  check('R66 latest balance = newest as_of, then newest created_at (the old row stays as history)', C.latestBalance(bal).id, 'new')
  // the loan: installments ×3 from January on the 18th, no VAT
  const loan = { id: 'loan', name: 'החזר הלוואה', category: 'business_fixed', amount_agorot: 3000000, includes_vat: false, frequency: 'installments', day_of_month: 18, start_month: '2027-01-01', end_month: null, installments_count: 3, review_note: 'מועד משוער', active: true, tag: 'loan' }
  check('R66 loan ₪30,000 → 3 × ₪10,000 on 18/01, 18/02, 18/03/2027', C.expandExpense(loan, '2026-12', '2027-12').map((o) => [o.date, o.amount]), [['2027-01-18', 1000000], ['2027-02-18', 1000000], ['2027-03-18', 1000000]])
  check('R66 TAG_LABEL loan = הלוואה', C.TAG_LABEL.loan, 'הלוואה')
}

// ── Repair 66 E/F/G: unbilled hours = next month's inflow · the month cards vs target · the remainder list ──
{
  const today = '2026-12-12'
  const cls = [{ id: 'hc', name: 'לקוח שעות', payment_terms: 'שוטף+30', hourly_rate: 400 }, { id: 'nr', name: 'ללא תעריף', payment_terms: null, hourly_rate: null }]
  const rows = [
    { client_id: 'hc', client_name: 'לקוח שעות', hours: 10, month: 12, year: 2026 },
    { client_id: 'hc', client_name: 'לקוח שעות', hours: 11.91, month: 12, year: 2026 },
    { client_id: 'hc', client_name: 'לקוח שעות', hours: 40, month: 11, year: 2026 }, // covered by the November hours deal
    { client_id: 'hc', client_name: 'לקוח שעות', hours: 5, month: 10, year: 2026 },  // uncovered, past → due today
    { client_id: 'nr', client_name: 'ללא תעריף', hours: 3, month: 12, year: 2026 },  // no rate → skipped
  ]
  const novDeal = deal('nov', { client_id: 'hc', client_name: 'לקוח שעות', kind: 'time_period', service_type: 'שירות משאבי אנוש', period_start: '2026-11-01', period_end: '2026-11-30', net_invoice_amount: 16000 })
  const ph = C.pendingHours(rows, cls, [novDeal], () => null, today)
  check('R66 F pendingHours: Dec 21.91 h × ₪400 = ₪8,764 → 05/01/2027; Oct uncovered → today; Nov covered + no-rate skipped',
    ph.map((h) => [h.workYm, h.date, h.net]), [['2026-10', today, 200000], ['2026-12', '2027-01-05', 876400]])
  check('R66 F drill text: "שעות דצמבר — <client> · ייגבה בתחילת ינואר"', ph.find((h) => h.workYm === '2026-12').desc, 'שעות דצמבר — לקוח שעות · ייגבה בתחילת ינואר')
  check('R66 F a fallen hours deal does not bill the hours', C.pendingHours(rows.slice(2, 3), cls, [{ ...novDeal, placement_status: 'not_completed' }], () => null, today).length, 1)
  const inp = base({ today, clients: cls, deals: [novDeal], events: [] })
  const without = C.buildCashflow(inp)
  check('R66 F no `hours` input → byte-identical to hours: []', JSON.stringify(C.buildCashflow({ ...inp, hours: [] })), JSON.stringify(without))
  const w = C.buildCashflow({ ...inp, hours: rows })
  const jan = w.months.find((m) => m.key === '2027-01'), jan0 = without.months.find((m) => m.key === '2027-01')
  check('R66 F engine: December hours = a "צפי" line in January, incl. VAT (₪10,341.52)', [jan.planned.filter((l) => l.id.startsWith('hours:')).map((l) => [l.date, l.amount, l.net]), jan.inflow - jan0.inflow], [[['2027-01-05', 1034152, 876400]], 1034152])
  check('R66 F engine: an uncovered past work month comes in this month (dated today)', w.months[0].planned.filter((l) => l.id.startsWith('hours:')).map((l) => l.date), [today])
  check('R66 F engine: hours revenue drives VAT + מקדמות of the next month', month(w, '2027-02').out.find((l) => l.id === 'vat:2027-01').amount - month(without, '2027-02').out.find((l) => l.id === 'vat:2027-01').amount, C.vatInside(1034152, 1800))
  check('R66 F engine: "כולל צפי" off → no hours line', C.buildCashflow({ ...inp, hours: rows, includePlanned: false }).months.flatMap((m) => m.planned).length, 0)
  // no double count: the same December hours once billed (a deal covering December + its event) → only the event
  const decDeal = deal('dec', { client_id: 'hc', client_name: 'לקוח שעות', kind: 'time_period', service_type: 'שירות משאבי אנוש', period_start: '2026-12-01', period_end: '2026-12-31', net_invoice_amount: 8764 })
  const decEv = ev('hd', { tx: 'dec', amount: 8764, status: 'billed', inv: 'H1', due: '2027-01-05', invDate: '2027-01-01' })
  const billed = C.buildCashflow({ ...inp, deals: [novDeal, decDeal], events: [decEv], hours: rows.slice(0, 2) })
  const janB = billed.months.find((m) => m.key === '2027-01')
  check('R66 F no double count: billed hours → counted once as the event, hours source 0', [janB.invoiced.map((l) => l.id), janB.planned.filter((l) => l.id.startsWith('hours:')).length, janB.inflow], [['invoiced:hd'], 0, C.grossOf(876400, 1800)])
  // the dashboard's 3-month forecast uses the same rule
  const pic = C.buildPicture({ events: [], deals: [novDeal], hours: [], clients: cls, today, serviceNameById: new Map(), pendingHoursRows: rows })
  check('R66 F row 5: January = the December hours, in "צפוי לחיוב" (before VAT, like the card)', [pic.row5.months[0].key, pic.row5.months[0].planned, pic.row5.months[0].hours, pic.row5.months[0].total, pic.row5.months[0].items[0].desc.startsWith('שעות דצמבר — לקוח שעות · ייגבה בתחילת ינואר')], ['2027-01', 876400, 876400, 876400, true])
  check('R66 F row 5 without pendingHoursRows = as before', C.buildPicture({ events: [], deals: [novDeal], hours: [], clients: cls, today, serviceNameById: new Map() }).row5.months[0].total, 0)
}
{
  // E: the month card vs its target
  check('R66 E monthVsTarget below: 37%, חסר, bar 0.37', (({ pct, gap, above, fill }) => [pct, gap, above, Math.round(fill * 100)])(C.monthVsTarget(5221972, 13964289)), [37, 8742317, false, 37])
  check('R66 E monthVsTarget above: "מעל היעד", bar capped at 100%', (({ pct, gap, above, fill }) => [pct, gap, above, fill])(C.monthVsTarget(150, 100)), [150, -50, true, 1])
  check('R66 E monthVsTarget equal = above (gap 0); target 0 → pct null', [C.monthVsTarget(100, 100).above, C.monthVsTarget(0, 0).pct, C.monthVsTarget(5, 0).fill], [true, null, 1])
  const inp = base({ today: '2026-12-12', balances: [{ id: 'b', as_of: '2026-12-10', amount_agorot: -5000000, note: null }],
    expenses: [{ id: 'x', name: 'שכר', category: 'payroll', amount_agorot: 2000000, includes_vat: false, frequency: 'monthly', day_of_month: 9, start_month: '2026-01-01', end_month: null, installments_count: null, review_note: null, active: true }] })
  const plan = C.requiredRevenuePlan({ ...inp, horizon: 12 }, { recoverByMonth: C.recoverByMonth('2026-12-12', 6) })
  const t = C.monthTargets(plan)
  check('R66 E monthTargets = the plan\'s money in per month (= Block 3 "יעד הכנסה לפי התוכנית")', [t.get('2027-01'), t.get('2027-03'), t.has('2028-01')], [plan.result.months[1].inflow, plan.result.months[3].inflow, false])
}
{
  // G: an unfilled position with an advance never appears in "יתרות שטרם נוצר להן חיוב" (drill, total, דוחות חיוב, admin card)
  const g = (id, o) => deal(id, { service_type: 'גיוס', service_type_id: null, close_date: '2026-11-28', candidate_name: null, work_start_date: null, entry_date: '2026-11-28', ...o })
  const deals = [g('open', { client_name: '[TEST-R66] פתוחה', net_invoice_amount: 54000 }), g('filled', { client_name: 'מאוישת', net_invoice_amount: 12000, candidate_name: 'דנה' }), deal('trn', { client_name: 'הדרכה', service_type: 'הדרכה', net_invoice_amount: 3003, close_date: null })]
  const evs = [
    { id: 'a', transaction_id: 'open', event_index: 1, amount: 5000, supplier_amount: 0, description: 'מקדמה', status: 'billed', billing_date: '2026-11-28', invoice_date: '2026-11-28', invoice_number: '1', due_date: '2026-11-30', payment_date: null, receipt_number: null, advance_applied: 5000, cancelled_reason: null },
    { id: 'f', transaction_id: 'filled', event_index: 1, amount: 3240, supplier_amount: 0, description: '30%', status: 'paid', billing_date: '2026-03-22', invoice_date: '2026-03-22', invoice_number: '2', due_date: '2026-04-22', payment_date: '2026-04-20', receipt_number: '3', advance_applied: 0, cancelled_reason: null },
  ]
  const pic = C.buildPicture({ events: evs, deals, hours: [], clients: [], today: '2026-12-12', serviceNameById: new Map() })
  check('R66 G drill: the open position is NOT listed; a filled deal and a non-גיוס deal still are', pic.row4.remainder.map((i) => [i.dealId, i.amount]), [['filled', 876000], ['trn', 300300]])
  check('R66 G card total = Σ the listed items', pic.row4.remainderTotal, 876000 + 300300)
  check('R66 G billableRemainderAgorot: open → 0 (the raw remainder ₪49,000 stays in בתהליך גיוס); fallen → 0; filled → remainder',
    [C.billableRemainderAgorot(deals[0], [evs[0]], 'גיוס'), C.billableRemainderAgorot({ ...deals[1], placement_status: 'not_completed' }, [evs[1]], 'גיוס'), C.billableRemainderAgorot(deals[1], [evs[1]], 'גיוס')], [0, 0, 876000])
  const cf = C.buildCashflow(base({ today: '2026-12-12', events: evs, deals, clients: [] }))
  check('R66 G sanity: the open position\'s remainder is exactly its "בתהליך גיוס" line (49,000 × 1.18)', cf.pipeline.map((l) => [l.dealId, l.amount]), [['open', 5782000]])
}

{
  // Repair 67 — one basis (incl. VAT) and one month (the engine's payment month) on the dashboard
  const today = '2026-12-12'
  const ev = (id, tx, o) => ({ id, transaction_id: tx, event_index: 1, amount: 10000, supplier_amount: 0, description: id, status: 'pending', billing_date: null, invoice_date: null, invoice_number: null, due_date: null, payment_date: null, receipt_number: null, advance_applied: 0, cancelled_reason: null, ...o })
  const deals = [deal('d1', { client_id: 'c30', client_name: 'שוטף 30' }), deal('d2', { client_id: 'cnone', client_name: 'ללא תנאים' }), deal('d3', { client_id: 'c30', client_name: 'שוטף 30' })]
  const clients = [{ id: 'c30', name: 'שוטף 30', payment_terms: 'שוטף+30', hourly_rate: null }, { id: 'cnone', name: 'ללא תנאים', payment_terms: null, hourly_rate: null }]
  const evs = [
    // planned for 20/01/2027, paid שוטף+30 → March: billed in January, PAID in March (before: January's card)
    ev('jan-bill', 'd1', { billing_date: '2027-01-20', amount: 10000 }),
    // planned in February, no terms → stays in February (the engine's fallback)
    ev('feb-noterms', 'd2', { billing_date: '2027-02-10', amount: 2000 }),
    // to_bill today (row 4) → invoiced today, שוטף+30 → paid in January (before: in no card)
    ev('to-bill', 'd3', { status: 'to_bill', billing_date: '2026-12-01', amount: 3000 }),
    // billed, due in February
    ev('billed', 'd1', { status: 'billed', billing_date: '2026-12-01', invoice_date: '2026-12-01', invoice_number: '9', due_date: '2027-02-28', amount: 5000 }),
    // paid this month (twice, for "נגבה החודש")
    ev('paid1', 'd1', { status: 'paid', invoice_date: '2026-11-01', invoice_number: '7', due_date: '2026-12-05', payment_date: '2026-12-06', receipt_number: '1', amount: 1234.56 }),
    ev('paid2', 'd3', { status: 'paid', invoice_date: '2026-10-01', invoice_number: '8', due_date: '2026-10-31', payment_date: '2026-12-02', receipt_number: '2', amount: 999.99 }),
  ]
  check('R67 plannedPaymentDate: max(planned, today) + terms; no terms → the invoicing date', [
    C.plannedPaymentDate('2027-01-20', 'שוטף+30', today).date.slice(0, 7), C.plannedPaymentDate('2027-02-10', null, today), C.plannedPaymentDate('2026-12-01', 'שוטף+30', today).date.slice(0, 7),
  ], ['2027-03', { date: '2027-02-10', due: null }, '2027-01'])
  const pic = C.buildPicture({ events: evs, deals, hours: [], clients, today, serviceNameById: new Map() })
  const cards = C.monthCardsIncVat(pic, 1800)
  const inp = base({ today, events: evs, deals, clients, includePlanned: true, includeOverdue: true })
  const cf = C.buildCashflow({ ...inp, horizon: 6 })
  const engineOf = (k) => [...cf.months[k].invoiced, ...cf.months[k].planned].reduce((s, l) => s + l.amount, 0)
  check('R67 E month cards bucket by the PAYMENT month (Jan: to-bill · Feb: billed + no-terms · Mar: jan-bill)', cards.map((c) => c.items.map((i) => i.id).sort()), [['to-bill'], ['billed', 'feb-noterms'], ['jan-bill']])
  check('R67 E each card = the engine\'s inflow of that month, incl. VAT, to the agora', cards.map((c) => c.total), [engineOf(1), engineOf(2), engineOf(3)])
  check('R67 E card amounts incl. VAT per line; billed + planned = total', cards.map((c) => [c.total, c.billed, c.planned, c.billed + c.planned === c.total]), [[354000, 0, 354000, true], [826000, 590000, 236000, true], [1180000, 0, 1180000, true]])
  const iv = C.inIncVat(pic, 1800)
  const plan = C.requiredRevenuePlan({ ...inp, horizon: 12 }, { recoverByMonth: C.recoverByMonth(today, 6) })
  const t = C.currentMonthTarget(inp, plan, 6)
  check('R67 D "נגבה החודש" incl. VAT = "נכנס עד כה" of יעד החודש, to the agora', [iv.P, iv.P === t.collectedSoFar], [C.grossOf(123456, 1800) + C.grossOf(99999, 1800), true])
  check('R67 D C / T / % incl. VAT (C = the T items paid this month, arrears included)', [iv.C, iv.T, iv.pct], [iv.P, iv.P, 100])
  check('R67 D drills incl. VAT = the headline', [iv.paidMonth.reduce((s, i) => s + i.amount, 0), iv.ytdItems.reduce((s, i) => s + i.amount, 0)], [iv.P, iv.ytd])
}

// ── Repair 68 F: card-paid expenses leave the bank on the card's settlement date ([TEST-R68] synthetic) ──
{
  const today = '2026-12-12'
  const MAX = { card: 'max:9001', label: 'מקס 9001', day: 15, lagDays: 3 }, CAL = { card: 'cal:9002', label: 'כאל 9002', day: 10, lagDays: 2 }
  const cardExp = (id, card, day, amount, pattern, o = {}) => ({ ...exp({ id, name: `[TEST-R68] ${id}`, amount, day, start: '2026-12-01', ...o }), payment_method: 'card', card_ref: card, match_pattern: pattern })
  const bankExp = exp({ id: 'bank1', name: '[TEST-R68] bank', amount: 50000, day: 20, start: '2026-12-01' })
  const exps = [cardExp('maxA', 'max:9001', 20, 10000, 'alpha', { end: '2026-12-01' }), cardExp('calA', 'cal:9002', 20, 20000, 'beta', { end: '2026-12-01' }), bankExp]
  const inp = base({ today, balances: [{ id: 'b', as_of: today, amount_agorot: 0, note: null }], expenses: exps, horizon: 3 })
  const plain = C.buildCashflow(inp)
  const withCards = C.buildCashflow({ ...inp, cards: { schedules: [MAX, CAL], settlements: [] } })
  const lineOf = (r, id) => r.months.flatMap((m) => m.out).filter((l) => l.itemKey === id).map((l) => l.date)
  check('R68 nextSettlementDate: 20/12 → MAX 15/01, Cal 10/01; 11/12 (cut-off 3) → 15/12; 13/12 → 15/01', [C.nextSettlementDate(MAX, '2026-12-20'), C.nextSettlementDate(CAL, '2026-12-20'), C.nextSettlementDate(MAX, '2026-12-11'), C.nextSettlementDate(MAX, '2026-12-13')], ['2027-01-15', '2027-01-10', '2026-12-15', '2027-01-15'])
  check('R68 a card expense on 20/12 leaves the bank 15/01 (MAX) / 10/01 (Cal)', [lineOf(withCards, 'maxA'), lineOf(withCards, 'calA')], [['2027-01-15'], ['2027-01-10']])
  check('R68 without `cards` the card expense stays on its own day (Repair 67 behaviour)', [lineOf(plain, 'maxA'), lineOf(plain, 'calA')], [['2026-12-20'], ['2026-12-20']])
  check('R68 a bank expense stays on its day', lineOf(withCards, 'bank1').slice(0, 2), ['2026-12-20', '2027-01-20'])
  check('R68 card lines carry the card + purchase day', withCards.months[1].out.filter((l) => l.card).map((l) => [l.card, l.boughtOn]), [['cal:9002', '2026-12-20'], ['max:9001', '2026-12-20']])
  check('R68 totals move between months only (Σ outflow over the horizon unchanged)', withCards.months.reduce((s, m) => s + m.outflow, 0), plain.months.reduce((s, m) => s + m.outflow, 0))
  // a known (imported) settlement: the actual total once; a matched expense occurrence is not counted again
  const inside = cardExp('maxB', 'max:9001', 1, 30000, 'gamma', { end: '2026-12-01' }) // 01/12 → MAX 15/12, which is imported
  const notInside = cardExp('maxC', 'max:9001', 2, 7000, 'delta', { end: '2026-12-01' }) // 02/12 → 15/12 too, but no matching row
  const st = { card: 'max:9001', label: 'מקס 9001', charge_date: '2026-12-15', total: 30000 + 12345, rows: [{ description: 'GAMMA SHOP', amount: 30500 }, { description: 'מסעדה', amount: 11845 }] }
  const k = C.buildCashflow({ ...inp, expenses: [inside, notInside], cards: { schedules: [MAX], settlements: [st] } })
  const dec = k.months[0]
  check('R68 imported settlement 15/12 = ONE line with the actual total', dec.out.filter((l) => l.category === 'cards').map((l) => [l.date, l.amount]), [['2026-12-15', 42345]])
  check('R68 an expense already inside the imported settlement is counted once (dropped)', dec.out.filter((l) => l.itemKey === 'maxB').length, 0)
  check('R68 an unmatched card expense for the same date stays (shifted to 15/12)', dec.out.filter((l) => l.itemKey === 'maxC').map((l) => [l.date, l.amount]), [['2026-12-15', 7000]])
  check('R68 December outflow = settlement + unmatched', dec.outflow, 42345 + 7000)
  check('R68 the settlement item row exists under "חיובי אשראי (בפועל)"', k.items.filter((i) => i.category === 'cards').map((i) => i.label), ['חיוב מקס 9001'])
  // input VAT keeps the purchase date
  const vatCard = cardExp('vatc', 'max:9001', 20, 11800, 'eps', { end: '2026-12-01', vat: true })
  const v0 = C.buildCashflow({ ...inp, expenses: [vatCard] }), v1 = C.buildCashflow({ ...inp, expenses: [vatCard], cards: { schedules: [MAX], settlements: [] } })
  const vatOf = (r) => r.months.flatMap((m) => m.out).filter((l) => l.kind === 'vat').map((l) => [l.forMonth, l.amount])
  check('R68 input VAT of a card expense stays in its purchase month (VAT lines identical)', vatOf(v1), vatOf(v0))
  // schedules + settlements from movements
  const mv = (o) => ({ id: o.id ?? Math.random().toString(36), source: o.src ?? 'max', account_ref: o.card ?? '9001', txn_date: o.txn, charge_date: o.charge, description: o.d ?? 'x', merchant_norm: 'x', amount: o.a ?? 100, kind: o.kind ?? 'spend', category_id: null })
  const hist = [...['2026-10-01', '2026-10-05', '2026-10-12'].map((t) => mv({ txn: t, charge: '2026-10-15' })), ...['2026-11-02', '2026-11-08', '2026-11-13'].map((t) => mv({ txn: t, charge: '2026-11-15' })),
    mv({ txn: '2026-12-05', charge: '2026-12-15', a: 5000 }), mv({ txn: '2026-12-06', charge: '2026-12-15', a: 2000, kind: 'balance_row' }), mv({ txn: '2026-12-01', charge: '2026-12-01', src: 'bank', card: 'mizrahi-business', kind: 'card_settlement', a: 999 })]
  check('R68 cardSchedules: day = most frequent charge day, lag = median cut-off', C.cardSchedules(hist, today).map((x) => [x.card, x.day, x.lagDays, x.label]), [['max:9001', 15, 2, 'מקס 9001']])
  check('R68 upcomingSettlements: charge after today, every row incl. balance rows, never a bank row', C.upcomingSettlements(hist, today).map((x) => [x.card, x.charge_date, x.total, x.rows.length]), [['max:9001', '2026-12-15', 7000, 2]])
}
// ── Repair 69.0: VAT / מקדמות paid by card (settings.tax_card_ref) · a guessed card never adds on top of an imported settlement ──
{
  const today = '2026-12-12'
  const MAX = { card: 'max:9001', label: 'מקס 9001', day: 15, lagDays: 3 }, CAL = { card: 'cal:9002', label: 'כאל 9002', day: 10, lagDays: 2 }
  const ev = [{ id: 'e1', transaction_id: 't1', amount: 10000, status: 'paid', description: null, invoice_number: '1', invoice_date: '2026-11-05', due_date: '2026-11-20', billing_date: '2026-11-05', payment_date: '2026-11-20', invoice_sent: true, invoice_send_date: null }]
  const inp = base({ today, balances: [{ id: 'b', as_of: today, amount_agorot: 0, note: null }], expenses: [], horizon: 3, events: ev })
  const taxOf = (r) => r.months.flatMap((m) => m.out).filter((l) => l.kind === 'vat' || l.kind === 'advance').map((l) => [l.kind, l.forMonth, l.date, l.card ?? null])
  const plain = C.buildCashflow({ ...inp, cards: { schedules: [MAX, CAL], settlements: [] } })
  const onCard = C.buildCashflow({ ...inp, settings: { ...inp.settings, tax_card_ref: 'cal:9002' }, cards: { schedules: [MAX, CAL], settlements: [] } })
  check('R69.0 without tax_card_ref VAT / מקדמות of November leave the bank on 15/12 (Repair 68 behaviour)', taxOf(plain).filter((t) => t[1] === '2026-11'), [['vat', '2026-11', '2026-12-15', null], ['advance', '2026-11', '2026-12-15', null]])
  check('R69.0 with tax_card_ref = Cal: paid 15/12 → leave the bank 10/01 on the card', taxOf(onCard).filter((t) => t[1] === '2026-11'), [['vat', '2026-11', '2027-01-10', 'cal:9002'], ['advance', '2026-11', '2027-01-10', 'cal:9002']])
  check('R69.0 tax amounts unchanged by the card (only the date moves)', onCard.months.flatMap((m) => m.out).filter((l) => l.forMonth === '2026-11' && (l.kind === 'vat' || l.kind === 'advance')).map((l) => l.amount), plain.months.flatMap((m) => m.out).filter((l) => l.forMonth === '2026-11' && (l.kind === 'vat' || l.kind === 'advance')).map((l) => l.amount))
  const noCards = C.buildCashflow({ ...inp, settings: { ...inp.settings, tax_card_ref: 'cal:9002' } })
  check('R69.0 tax_card_ref without `cards` = no move (byte-identical to no setting)', JSON.stringify(noCards), JSON.stringify(C.buildCashflow(inp)))
  // a tax line that lands on an imported settlement carrying a tax row is inside its total
  const st = { card: 'cal:9002', label: 'כאל 9002', charge_date: '2027-01-10', total: 99999, rows: [{ description: 'גביית מעמ אינטרנט שע"מ', amount: 50000 }, { description: 'נציבות מס הכנסה ומיסים', amount: 49999 }] }
  const known = C.buildCashflow({ ...inp, settings: { ...inp.settings, tax_card_ref: 'cal:9002' }, cards: { schedules: [MAX, CAL], settlements: [st] } })
  check('R69.0 VAT + מקדמות inside an imported Cal settlement are not added again', [taxOf(known).filter((t) => t[1] === '2026-11').length, known.months[1].out.filter((l) => l.category === 'cards').map((l) => l.amount)], [0, [99999]])
  // a card expense without a pattern (guessed card) never adds on top of an imported settlement; with a pattern it still does
  const guess = { ...exp({ id: 'g', name: '[TEST-R69] guess', amount: 36000, day: 1, start: '2026-12-01', end: '2026-12-01' }), payment_method: 'card', card_ref: 'max:9001', match_pattern: null }
  const pat = { ...exp({ id: 'p', name: '[TEST-R69] pat', amount: 4000, day: 2, start: '2026-12-01', end: '2026-12-01' }), payment_method: 'card', card_ref: 'max:9001', match_pattern: 'zzz' }
  const stM = { card: 'max:9001', label: 'מקס 9001', charge_date: '2026-12-15', total: 50000, rows: [{ description: 'משהו', amount: 50000 }] }
  const g = C.buildCashflow({ ...inp, events: [], expenses: [guess, pat], cards: { schedules: [MAX], settlements: [stM] } })
  check('R69.0 guessed card (no pattern) on an imported settlement → absorbed; patterned unmatched → added', g.months[0].out.filter((l) => l.kind === 'expense').map((l) => [l.itemKey, l.amount]).sort(), [['card:max:9001', 50000], ['p', 4000]])
}
// ── Repair 68 D: "לאן הלך הכסף החודש" ──
{
  const cats = [{ id: 'r', name: 'מסעדות וכיבוד', savable: true, sort: 1, hint: null }, { id: 't', name: 'מסים ורשויות', savable: false, sort: 20, hint: null }, { id: 'u', name: 'לא משויך', savable: false, sort: 99, hint: null }, { id: 's', name: 'חיסכון/קרן כספית', savable: true, sort: 9, hint: null }]
  const mv = (charge, a, cat, o = {}) => ({ id: Math.random().toString(36), source: o.src ?? 'max', account_ref: '9001', txn_date: charge, charge_date: charge, description: o.d ?? 'שניצל', merchant_norm: o.m ?? 'שניצל', amount: a, kind: o.kind ?? 'spend', category_id: cat })
  const movs = [mv('2026-12-15', 10000, 'r'), mv('2026-12-15', -2000, 'r', { d: 'זיכוי' }), mv('2026-12-10', 50000, 't', { src: 'bank' }), mv('2026-12-08', 300000, 's', { src: 'bank', kind: 'transfer' }),
    mv('2026-12-09', -900000, 's', { src: 'bank', kind: 'transfer' }), mv('2026-12-10', 77777, null, { src: 'bank', kind: 'card_settlement' }), mv('2026-12-03', 1500, 'u', { d: 'חנות X', m: 'חנות x' }),
    mv('2026-11-15', 4000, 'r'), mv('2026-10-15', 8000, 'r'), mv('2026-12-01', -500000, null, { src: 'bank', kind: 'income' })]
  const ms = C.monthSpending(movs, cats, '2026-12')
  check('R68 D savable sorted by amount; refunds net; fund purchase counted, redemption not', ms.savable.map((r) => [r.name, r.amount]), [['חיסכון/קרן כספית', 300000], ['מסעדות וכיבוד', 8000]])
  check('R68 D card_settlement / income never counted; total = spend + transfers out', [ms.total, ms.savableTotal, ms.savablePct], [8000 + 50000 + 300000 + 1500, 308000, Math.round(308000 * 100 / 359500)])
  check('R68 D 6-month average over the months that have data (Nov + Oct)', ms.savable.find((r) => r.id === 'r').avg6, 6000)
  check('R68 D "לא משויך" + merchants', [ms.unassigned?.amount, ms.unassignedMerchants.map((u) => [u.merchant, u.count])], [1500, [['חנות x', 1]]])
  check('R68 D revenue equivalent of saving ₪100 at 18% / 11% = ₪132.58 (factor from the rates, not hard-coded)', [C.revenueEquivalent(10000, 1800, 1100), Math.round(C.revenueFactor(1800, 1100) * 100) / 100], [13258, 1.33])
  const rec = C.reconcile([mv('2026-12-10', 10000, 'r', { src: 'cal' }), mv('2026-12-10', 2000, 'r', { src: 'cal', kind: 'balance_row' }), mv('2026-12-11', 12000, null, { src: 'bank', kind: 'card_settlement', d: 'הרשאה כאל (י)' }),
    mv('2026-12-10', 500, 'r', { src: 'amex' }), mv('2026-12-10', 700, null, { src: 'bank', kind: 'card_settlement', d: 'הרשאה אמריקן אקספרס(י)' }), mv('2026-12-02', 300, null, { src: 'bank', kind: 'card_settlement', d: 'ויזה כא"ל (י)' }), mv('2026-12-15', 900, 'r')], '2026-12', '2026-12-12')
  check('R68 D reconciliation: Cal match (bank a day later), Amex gap, a bank debit without a file, MAX pending', rec.map((r) => [r.provider, r.charge_date, r.status, r.cards, r.bank]), [['cal', '2026-12-02', 'missing_file', 0, 300], ['amex', '2026-12-10', 'gap', 500, 700], ['cal', '2026-12-10', 'match', 12000, 12000], ['max', '2026-12-15', 'pending', 900, null]])
}

console.log(`\n${passes} passed, ${fails} failed`)
if (fails) process.exit(1)
