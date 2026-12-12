// Repair 68: bundles the CURRENT engine + plan + dashboard modules and the same modules of commit 6bd9a10 (Repair 66 HEAD) for parity; loads the real inputs read-only.
// for the QA scripts, and loads the REAL inputs read-only with the service role (exactly the page's queries).
import { writeFileSync, unlinkSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { svc } from '../r66/lib.mjs'
const root = resolve('.')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r68-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
// BASE = the engine + plan module of commit 542eeee (Repair 65 HEAD, before Repair 66) — the parity reference
const BASE_REV = '4353299'
const entry = resolve(root, 'src/lib/__r68_qa_entry.ts'), r62src = resolve(root, 'src/lib/__r68_qa_base.ts')
const baseCf = resolve(root, 'src/lib/__r68_base_cashflow.ts'), basePlan = resolve(root, 'src/lib/__r68_base_plan.ts')
writeFileSync(entry, "export * from './cashflow'\nexport * from './cashflowPlan'\nexport * from './dashboardMoney'\nexport { buildPicture } from './statusPicture'\nexport { fetchBonusEvents } from './bonus'\nexport * from './financeMoney'\n")
writeFileSync(baseCf, execSync(`git show ${BASE_REV}:src/lib/cashflow.ts`, { encoding: 'utf8' }))
writeFileSync(basePlan, execSync(`git show ${BASE_REV}:src/lib/cashflowPlan.ts`, { encoding: 'utf8' }).split("'@/lib/cashflow'").join("'./__r68_base_cashflow'"))
writeFileSync(r62src, "export * from './__r68_base_cashflow'\nexport * from './__r68_base_plan'\n")
const plug = { name: 'stub', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try {
  for (const [input, file] of [[entry, `${tmp}/r68-qa.bundle.mjs`], [r62src, `${tmp}/r68-qa-r62.bundle.mjs`]]) {
    await build({ input, resolve: { alias: { '@': resolve(root, 'src') } }, plugins: [plug], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' })
  }
} finally { for (const f of [entry, r62src, baseCf, basePlan]) unlinkSync(f) }
export const C = await import(pathToFileURL(`${tmp}/r68-qa.bundle.mjs`).href + '?t=' + Date.now())
export const BASE = await import(pathToFileURL(`${tmp}/r68-qa-r62.bundle.mjs`).href + '?t=' + Date.now())

const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }
/** The page's inputs, read-only. today = Jerusalem date. */
export async function loadReal() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
  const [settings, expenses, balances, ev, tx, cl, st, profiles, scenario, hr] = await Promise.all([
    svc.from('cashflow_settings').select('*').maybeSingle(),
    svc.from('cashflow_expenses').select('*').order('category').order('created_at').order('name'),
    svc.from('cashflow_bank_balances').select('id, as_of, amount_agorot, note, created_at').order('as_of', { ascending: false }).order('created_at', { ascending: false }),
    svc.from('billing_events').select('id, transaction_id, amount, status, description, invoice_number, invoice_date, due_date, billing_date, payment_date, invoice_sent, invoice_send_date'),
    svc.from('transactions').select('id, client_id, client_name, net_invoice_amount, placement_status, needs_approval, approved_at, position_name, candidate_name, service_type, service_type_id, close_date, work_start_date, kind, period_start, period_end'),
    svc.from('clients').select('id, name, payment_terms, hourly_rate'),
    svc.from('service_types').select('id, name'),
    svc.from('profiles').select('*').not('bonus_model', 'is', null),
    svc.from('cashflow_scenario_items').select('*'),
    svc.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null),
  ])
  const bonusEvents = await C.fetchBonusEvents(svc)
  const ym0 = today.slice(0, 7)
  const prof = must(profiles).filter((p) => p.status !== 'inactive')
  const bonuses = C.bonusInputs(prof, bonusEvents, ym0, C.addMonths(ym0, -24), C.addMonths(ym0, 30))
  const stName = new Map(must(st).map((s) => [s.id, s.name]))
  return {
    today, settings: must(settings), expenses: must(expenses).map((e) => ({ ...e, amount_agorot: Number(e.amount_agorot) })),
    balances: must(balances).map((b) => ({ ...b, amount_agorot: Number(b.amount_agorot) })),
    events: must(ev), deals: must(tx), clients: must(cl), bonuses, serviceName: (d) => (d.service_type_id ? stName.get(d.service_type_id) : null) ?? d.service_type,
    scenario: must(scenario), hours: must(hr), serviceNames: Object.fromEntries(must(st).map((s) => [s.id, s.name])),
    movements: await loadMovements(),
  }
}
/** Repair 68: every finance movement (paged), amounts in agorot — the same shape as fetchFinanceMovements. */
export async function loadMovements() {
  const out = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await svc.from('finance_movements').select('id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, original_amount, original_currency').order('charge_date').order('id').range(from, from + 999))
    for (const r of rows) out.push({ ...r, amount: C.decToAgorot(r.amount), original_amount: r.original_amount == null ? null : C.decToAgorot(r.original_amount) })
    if (rows.length < 1000) return out
  }
}
export const inputOf = (d, o = {}) => ({
  today: d.today, settings: d.settings, expenses: d.expenses, balances: d.balances, events: d.events, deals: d.deals, clients: d.clients,
  bonuses: d.bonuses, serviceNames: d.serviceNames, hours: d.hours,
  ...(o.noCards ? {} : { cards: { schedules: C.cardSchedules(d.movements, d.today), settlements: C.upcomingSettlements(d.movements, d.today) } }),
  includePrivate: true, includeOverdue: d.settings.include_overdue_in_current_month, includePlanned: d.settings.include_planned_not_invoiced, ...o,
})
