// Repair 77: bundles the CURRENT engine + plan modules and the same modules of commit 10653b5 (Repair 76 HEAD) for
// parity; loads the REAL inputs read-only exactly like usePlanBasis (incl. the card inputs from finance_movements).
import { writeFileSync, unlinkSync, mkdirSync, rmSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { svc } from '../r76/lib.mjs'
export { svc }
const root = resolve('.')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r77e-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const BASE_REV = '10653b5'
const MODS = ['cashflow', 'cashflowPlan', 'finance', 'hoursForecast', 'financeMoney']
const entry = resolve(root, 'src/lib/__r77_qa_entry.ts'), baseEntry = resolve(root, 'src/lib/__r77_qa_base.ts')
const EXP = "export * from './X/cashflow'\nexport * from './X/cashflowPlan'\nexport { cardSchedules, upcomingSettlements, cardLabel } from './X/financeMoney'\n"
writeFileSync(entry, EXP.split('./X/').join('./') + "export { fetchBonusEvents } from './bonus'\nexport * from './taxRows'\n")
const baseDir = resolve(root, 'src/lib/__r77base')
mkdirSync(baseDir, { recursive: true })
for (const m of MODS) {
  let src = execSync(`git show ${BASE_REV}:src/lib/${m}.ts`, { encoding: 'utf8' })
  for (const o of MODS) src = src.split(`'@/lib/${o}'`).join(`'./${o}'`)
  writeFileSync(`${baseDir}/${m}.ts`, src)
}
writeFileSync(baseEntry, EXP.split('./X/').join('./__r77base/'))
const plug = { name: 'stub', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try {
  for (const [input, file] of [[entry, `${tmp}/r77-qa.bundle.mjs`], [baseEntry, `${tmp}/r77-qa-base.bundle.mjs`]]) {
    await build({ input, resolve: { alias: { '@': resolve(root, 'src') } }, plugins: [plug], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' })
  }
} finally { unlinkSync(entry); unlinkSync(baseEntry); rmSync(baseDir, { recursive: true, force: true }) }
export const C = await import(pathToFileURL(`${tmp}/r77-qa.bundle.mjs`).href + '?t=' + Date.now())
export const BASE = await import(pathToFileURL(`${tmp}/r77-qa-base.bundle.mjs`).href + '?t=' + Date.now())
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }
const MOV_COLS = 'id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, original_amount, original_currency, provider_category, value_date, reference, balance_after, txn_type, provider_note, fx_rate, pay_method'
async function movements() {
  const out = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await svc.from('finance_movements').select(MOV_COLS).order('charge_date').order('id').range(from, from + 999))
    out.push(...rows.map((r) => ({ ...r, amount: Number(r.amount), original_amount: r.original_amount == null ? null : Number(r.original_amount), balance_after: r.balance_after == null ? null : Number(r.balance_after) })))
    if (rows.length < 1000) return out
  }
}
export async function loadReal() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
  const [settings, expenses, balances, ev, tx, cl, st, profiles, hr] = await Promise.all([
    svc.from('cashflow_settings').select('*').maybeSingle(),
    svc.from('cashflow_expenses').select('*').order('category').order('created_at').order('name'),
    svc.from('cashflow_bank_balances').select('id, as_of, amount_agorot, note, created_at').order('as_of', { ascending: false }).order('created_at', { ascending: false }),
    svc.from('billing_events').select('id, transaction_id, amount, status, description, invoice_number, invoice_date, due_date, billing_date, payment_date, invoice_sent, invoice_send_date, advance_applied, paperless_issue_status'),
    svc.from('transactions').select('id, client_id, client_name, net_invoice_amount, placement_status, needs_approval, approved_at, position_name, candidate_name, service_type, service_type_id, close_date, work_start_date, kind, period_start, period_end, custom_fields'),
    svc.from('clients').select('id, name, payment_terms, hourly_rate'),
    svc.from('service_types').select('id, name'),
    svc.from('profiles').select('*').not('bonus_model', 'is', null),
    svc.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null),
  ])
  const bonusEvents = await C.fetchBonusEvents(svc)
  const ym0 = today.slice(0, 7)
  const prof = must(profiles).filter((p) => p.status !== 'inactive')
  const movs = await movements()
  return {
    today, settings: must(settings), expenses: must(expenses), balances: must(balances),
    events: must(ev), deals: must(tx), clients: must(cl), hours: must(hr), serviceNames: Object.fromEntries(must(st).map((s) => [s.id, s.name])),
    bonuses: C.bonusInputs(prof, bonusEvents, ym0, C.addMonths(ym0, -24), C.addMonths(ym0, 30)),
    cards: { schedules: C.cardSchedules(movs, today), settlements: C.upcomingSettlements(movs, today) },
  }
}
/** usePlanBasis: base (horizon), plan, the month target. */
export function planBasis(M, d, expenses = d.expenses) {
  const s = d.settings
  const N = M.clampRecover(s.recover_months ?? 6), H = M.planHorizon(N)
  const input = { today: d.today, settings: s, expenses, balances: d.balances, events: d.events, deals: d.deals, clients: d.clients, bonuses: d.bonuses,
    includePrivate: true, includeOverdue: s.include_overdue_in_current_month, includePlanned: s.include_planned_not_invoiced,
    serviceNames: d.serviceNames, hours: d.hours, cards: d.cards }
  const base = M.buildCashflow({ ...input, horizon: H })
  const plan = M.requiredRevenuePlan({ ...input, horizon: H }, { recoverByMonth: M.recoverByMonth(d.today, N) })
  const target = M.currentMonthTarget(input, plan, N)
  return { input, base, plan, target, N, H }
}
