// Repair 62 QA — READ-ONLY reconciliation of the cash-flow engine against the existing screens, on REAL data
// (service role, SELECT only). Current Jerusalem month:
//   "חשבונות שהופקו" + "באיחור" ÷ 1.18 = תמונת מצב's R_upcoming + R_late   (buildPicture, Repair 49)
//   the bonus rows = the /bonuses engine (buildBonusLedger) for the same employee and month
// Prints the first 3 months (opening / inflow / outflow / closing) and writes out/forecast.json.
import { writeFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'rolldown'
import { svc, check, summary } from './lib.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r62-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
writeFileSync(`${tmp}/r62-recon-entry.ts`, [
  `export * from '${resolve(root, 'src/lib/cashflow.ts').split('\\').join('/')}'`,
  `export { buildPicture } from '${resolve(root, 'src/lib/statusPicture.ts').split('\\').join('/')}'`,
  `export { fetchBonusEvents, buildBonusLedger, normalizeLead } from '${resolve(root, 'src/lib/bonus.ts').split('\\').join('/')}'`,
  `export { jerusalemYearMonth } from '${resolve(root, 'src/lib/finance.ts').split('\\').join('/')}'`,
].join('\n') + '\n')
const bundle = `${tmp}/r62-recon.bundle.mjs`
await build({
  input: `${tmp}/r62-recon-entry.ts`,
  resolve: { alias: { '@': resolve(root, 'src') } },
  plugins: [{ name: 'stub-supabase', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }],
  platform: 'node', output: { file: bundle, format: 'esm' }, logLevel: 'silent',
})
const C = await import(pathToFileURL(bundle).href + '?t=' + Date.now())
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }

const today = C.jerusalemYearMonth().today
const ym0 = today.slice(0, 7)
const [events, deals, clients, expenses, balances, settings, profiles, bonusEvents, allEvents, allDeals, services, hours] = await Promise.all([
  svc.from('billing_events').select('id, transaction_id, amount, status, description, invoice_number, invoice_date, due_date, billing_date, payment_date').then(must),
  svc.from('transactions').select('id, client_id, client_name, net_invoice_amount, placement_status, needs_approval, approved_at, position_name, candidate_name').then(must),
  svc.from('clients').select('id, name, payment_terms, hourly_rate').then(must),
  svc.from('cashflow_expenses').select('*').then(must),
  svc.from('cashflow_bank_balances').select('*').then(must),
  svc.from('cashflow_settings').select('*').single().then(must),
  svc.from('profiles').select('*').not('bonus_model', 'is', null).then(must),
  C.fetchBonusEvents(svc),
  svc.from('billing_events').select('*').then(must),
  svc.from('transactions').select('*').then(must),
  svc.from('service_types').select('id, name').then(must),
  svc.from('hours_log').select('client_id, client_name, hours').limit(1).then(must),
])
const active = profiles.filter((p) => p.status !== 'inactive')
const bonuses = C.bonusInputs(active, bonusEvents, ym0, C.addMonths(ym0, -24), C.addMonths(ym0, 11))
const r = C.buildCashflow({
  today, settings, expenses: expenses.map((e) => ({ ...e, amount_agorot: Number(e.amount_agorot) })), balances,
  events, deals, clients, bonuses, includePrivate: true, includeOverdue: true, includePlanned: true,
})

// ── 1. collections vs תמונת מצב ──
const pic = C.buildPicture({ events: allEvents, deals: allDeals, serviceNameById: new Map(services.map((s) => [s.id, s.name])), clients, hours, today })
const m0 = r.months[0]
const netSum = (ls) => ls.reduce((s, l) => s + l.net, 0)
const invNet = netSum(m0.invoiced), ovNet = netSum(m0.overdue)
const Rup = pic.row2.total, Rlate = pic.row3.total
console.log(`\n${today}: invoiced ₪${invNet / 100} + overdue ₪${ovNet / 100} (before VAT) vs R_upcoming ₪${Rup / 100} + R_late ₪${Rlate / 100}`)
check('חשבונות שהופקו (current month) ÷ 1.18 = R_upcoming', invNet === Rup, `${invNet} vs ${Rup}`)
check('באיחור ÷ 1.18 = R_late', ovNet === Rlate, `${ovNet} vs ${Rlate}`)
check('gross = net × 1.18 on every inflow line (agorot)', [...m0.invoiced, ...m0.overdue].every((l) => l.amount === Math.round(l.net * 11800 / 10000)))
check('same event sets (ids)', JSON.stringify(m0.invoiced.map((l) => l.id.split(':')[1]).sort()) === JSON.stringify(pic.row2.items.map((i) => i.id).sort())
  && JSON.stringify(m0.overdue.map((l) => l.id.split(':')[1]).sort()) === JSON.stringify(pic.row3.items.map((i) => i.id).sort()))

// ── 2. bonus rows vs the /bonuses engine ──
for (const p of active) {
  const tiers = p.bonus_model?.tiers ?? []
  const led = C.buildBonusLedger(bonusEvents.filter((e) => C.normalizeLead(e.service_lead) === C.normalizeLead(p.full_name)), tiers, ym0)
  const prevYm = C.addMonths(ym0, -1)
  const prev = led.get(prevYm), cur = led.get(ym0)
  const paidNow = r.months[0].out.concat(r.carried.map((l) => ({ ...l, amount: -l.amount }))).filter((l) => l.kind === 'bonus' && l.label === `בונוס ${p.full_name}` && l.forMonth === prevYm)
  const paidNext = r.months[1].out.filter((l) => l.kind === 'bonus' && l.label === `בונוס ${p.full_name}` && l.forMonth === ym0)
  const wantPrev = Math.round((prev?.actualBonus ?? 0) * 100), wantCur = Math.round((cur?.forecastBonus ?? 0) * 100)
  const allPrev = r.months.flatMap((m) => m.out).filter((l) => l.kind === 'bonus' && l.label === `בונוס ${p.full_name}` && l.forMonth === prevYm)
  console.log(`${p.full_name}: /bonuses ${prevYm} actual ₪${wantPrev / 100} (paid ${C.addMonths(ym0, 0)}-${String(settings.salary_payment_day).padStart(2, '0')}), ${ym0} תחזית ₪${wantCur / 100} (actual so far ₪${cur?.actualBonus ?? 0}) → paid next month`)
  // The previous month's bonus is paid on the salary day of THIS month. When that day is already behind us it is part of
  // the bank balance (not a future flow) — so check it on the same data as seen the day before the salary day.
  const payDay = `${ym0}-${String(settings.salary_payment_day).padStart(2, '0')}`
  const before = C.buildCashflow({ today: C.addMonths(ym0, 0) + '-01' < payDay ? `${ym0}-01` : today, settings, expenses: [], balances: [], events, deals, clients, bonuses, includePrivate: true, includeOverdue: true, includePlanned: true })
  const lineBefore = before.months[0].out.find((l) => l.kind === 'bonus' && l.label === `בונוס ${p.full_name}` && l.forMonth === prevYm)
  check(`bonus ${p.full_name} ${prevYm} = /bonuses actual, paid ${payDay} with the salary (seen from ${ym0}-01)`, (lineBefore?.amount ?? 0) === wantPrev && (wantPrev === 0 || lineBefore.date === payDay), `${lineBefore?.amount ?? 0} vs ${wantPrev}`)
  check(`today (${today}) ${payDay < today ? 'after' : 'before'} the salary day → ${payDay < today ? 'not' : ''} a future flow this month`, payDay < today ? paidNow.length === 0 || paidNow.every((l) => l.date <= today) : paidNow.length > 0 || wantPrev === 0)
  check(`bonus ${p.full_name} ${ym0} (paid next month) = /bonuses תחזית`, (paidNext[0]?.amount ?? 0) === wantCur, `${paidNext[0]?.amount ?? 0} vs ${wantCur}`)
}

// ── 3. structure + the first 3 months ──
let chain = true
for (let k = 1; k < r.months.length; k++) if (r.months[k].opening !== r.months[k - 1].closing) chain = false
check('closing chain on real data', chain)
check('every month: closing = opening + inflow − outflow', r.months.every((m) => m.closing === m.opening + m.inflow - m.outflow))
check('every month: inflow = Σ lines, outflow = Σ lines', r.months.every((m) => m.inflow === [...m.invoiced, ...m.overdue, ...m.planned].reduce((s, l) => s + l.amount, 0) && m.outflow === m.out.reduce((s, l) => s + l.amount, 0)))
const sh = (a) => (a / 100).toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
console.log(`\nbalance entry: ${r.balance ? r.balance.as_of + ' ₪' + sh(r.balance.amount_agorot) : 'none (opening 0)'}`)
for (const m of r.months.slice(0, 3)) {
  const cat = {}
  for (const l of m.out) cat[l.category] = (cat[l.category] ?? 0) + l.amount
  console.log(`${m.key}: opening ₪${sh(m.opening)} · inflow ₪${sh(m.inflow)} (invoiced ${sh(m.invoiced.reduce((s, l) => s + l.amount, 0))}, overdue ${sh(m.overdue.reduce((s, l) => s + l.amount, 0))}, planned ${sh(m.planned.reduce((s, l) => s + l.amount, 0))}) · outflow ₪${sh(m.outflow)} · closing ₪${sh(m.closing)}${m.negative ? ' (negative)' : ''}${m.lowBalance ? ' (low)' : ''}`)
  console.log('    by category: ' + Object.entries(cat).map(([k, v]) => `${k} ${sh(v)}`).join(' · '))
  const taxes = m.out.filter((l) => l.kind === 'vat' || l.kind === 'advance').map((l) => `${l.label} ${l.forMonth} ${sh(l.amount)}`)
  console.log('    taxes: ' + taxes.join(' · '))
}
console.log(`unplaced: ${r.unplaced.length} items ₪${sh(r.unplaced.reduce((s, l) => s + l.amount, 0))} incl. VAT`)
writeFileSync('scripts/r62/out/forecast.json', JSON.stringify({ today, months: r.months.map((m) => ({ key: m.key, opening: m.opening, inflow: m.inflow, outflow: m.outflow, closing: m.closing })) }, null, 1))
summary()
