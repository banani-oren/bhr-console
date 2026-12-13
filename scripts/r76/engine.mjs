// Repair 76: bundles the CURRENT engine + plan + dashboard modules and the same modules of commit 71d4057 (Repair 75
// HEAD) for parity; loads the REAL inputs read-only with the page's queries (Repair 76 selects).
import { writeFileSync, unlinkSync, mkdirSync, rmSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { svc } from '../r66/lib.mjs'
export { svc }
const root = resolve('.')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r76e-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const BASE_REV = '71d4057'
const MODS = ['cashflow', 'cashflowPlan', 'statusPicture', 'dashboardMoney', 'finance', 'hoursForecast']
const entry = resolve(root, 'src/lib/__r76_qa_entry.ts'), baseEntry = resolve(root, 'src/lib/__r76_qa_base.ts')
const EXP = "export * from './X/cashflow'\nexport * from './X/cashflowPlan'\nexport * from './X/dashboardMoney'\nexport { buildPicture } from './X/statusPicture'\n"
writeFileSync(entry, EXP.split('./X/').join('./') + "export { fetchBonusEvents } from './bonus'\n")
const baseDir = resolve(root, 'src/lib/__r76base')
mkdirSync(baseDir, { recursive: true })
for (const m of MODS) {
  let src = execSync(`git show ${BASE_REV}:src/lib/${m}.ts`, { encoding: 'utf8' })
  for (const o of MODS) src = src.split(`'@/lib/${o}'`).join(`'./${o}'`)
  writeFileSync(`${baseDir}/${m}.ts`, src)
}
writeFileSync(baseEntry, EXP.split('./X/').join('./__r76base/'))
const plug = { name: 'stub', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try {
  for (const [input, file] of [[entry, `${tmp}/r76-qa.bundle.mjs`], [baseEntry, `${tmp}/r76-qa-base.bundle.mjs`]]) {
    await build({ input, resolve: { alias: { '@': resolve(root, 'src') } }, plugins: [plug], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' })
  }
} finally { unlinkSync(entry); unlinkSync(baseEntry); rmSync(baseDir, { recursive: true, force: true }) }
export const C = await import(pathToFileURL(`${tmp}/r76-qa.bundle.mjs`).href + '?t=' + Date.now())
export const BASE = await import(pathToFileURL(`${tmp}/r76-qa-base.bundle.mjs`).href + '?t=' + Date.now())
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data }
export async function loadReal() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  const [settings, expenses, balances, ev, tx, cl, st, profiles, hr, evAll, txAll, clPic, hrM] = await Promise.all([
    svc.from('cashflow_settings').select('*').maybeSingle(),
    svc.from('cashflow_expenses').select('*').order('category').order('created_at').order('name'),
    svc.from('cashflow_bank_balances').select('id, as_of, amount_agorot, note, created_at').order('as_of', { ascending: false }).order('created_at', { ascending: false }),
    svc.from('billing_events').select('id, transaction_id, amount, status, description, invoice_number, invoice_date, due_date, billing_date, payment_date, invoice_sent, invoice_send_date, advance_applied, paperless_issue_status'),
    svc.from('transactions').select('id, client_id, client_name, net_invoice_amount, placement_status, needs_approval, approved_at, position_name, candidate_name, service_type, service_type_id, close_date, work_start_date, kind, period_start, period_end, custom_fields'),
    svc.from('clients').select('id, name, payment_terms, hourly_rate'),
    svc.from('service_types').select('id, name'),
    svc.from('profiles').select('*').not('bonus_model', 'is', null),
    svc.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null),
    svc.from('billing_events').select('*'), svc.from('transactions').select('*'),
    svc.from('clients').select('id, name, hourly_rate, payment_terms'),
    svc.from('hours_log').select('client_id, client_name, hours').eq('month', m).eq('year', y).is('billed_transaction_id', null),
  ])
  const bonusEvents = await C.fetchBonusEvents(svc)
  const ym0 = today.slice(0, 7)
  const prof = must(profiles).filter((p) => p.status !== 'inactive')
  const bonuses = C.bonusInputs(prof, bonusEvents, ym0, C.addMonths(ym0, -24), C.addMonths(ym0, 30))
  return {
    today, settings: must(settings), expenses: must(expenses).map((e) => ({ ...e, amount_agorot: Number(e.amount_agorot) })),
    balances: must(balances).map((b) => ({ ...b, amount_agorot: Number(b.amount_agorot) })),
    events: must(ev), deals: must(tx), clients: must(cl), bonuses, hours: must(hr), serviceNames: Object.fromEntries(must(st).map((s) => [s.id, s.name])),
    pic: { events: must(evAll), deals: must(txAll), serviceNameById: new Map(must(st).map((s) => [s.id, s.name])), clients: must(clPic), hours: must(hrM), today, pendingHoursRows: must(hr) },
  }
}
export const inputOf = (d, o = {}) => ({
  today: d.today, settings: d.settings, expenses: d.expenses, balances: d.balances, events: d.events, deals: d.deals, clients: d.clients,
  bonuses: d.bonuses, serviceNames: d.serviceNames, hours: d.hours, includePrivate: true, includeOverdue: d.settings.include_overdue_in_current_month, includePlanned: d.settings.include_planned_not_invoiced, ...o,
})
/** The dashboard numbers (incl. VAT) + the /cashflow pipeline, from module set M. */
export function dashboard(M, d) {
  const vat = d.settings.vat_rate_bp
  const pic = M.buildPicture(d.pic)
  const N = M.clampRecover(d.settings.recover_months)
  const inp = inputOf(d)
  const plan = M.requiredRevenuePlan({ ...inp, horizon: M.planHorizon(N) }, { recoverByMonth: M.recoverByMonth(d.today, N) })
  const t = M.currentMonthTarget(inp, plan, N)
  const due = M.dueIncVat(pic, vat)
  const bar = M.targetBar(t, due)
  const cf = M.buildCashflow(inp)
  const ag = (x) => (x / 100).toFixed(2)
  return {
    target: { target: ag(bar.target), in: ag(bar.collected), upcoming: ag(bar.upcoming), late: ag(bar.late), missing: ag(bar.missing) },
    pipeline: cf.pipeline.map((l) => [l.label, l.desc, ag(l.amount)]),
    pipelineTotal: ag(cf.pipeline.reduce((s, l) => s + l.amount, 0)),
    toBill: pic.row4.items.map((i) => [i.client, i.desc, ag(i.amount)]),
    open: pic.row6.open.map((i) => [i.client, i.desc]),
    _pic: pic, _cf: cf,
  }
}
