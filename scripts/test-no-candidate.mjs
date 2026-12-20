// Repair 76 — unit tests: no candidate → no placement events.   npm run test:no-candidate
// D1 in every event-creating path (buildDealEvents: new deal, re-save, reconcile, not-completed carry, recruiter shape),
// the remainder stays "על העץ" (isTreeEvent / isOpenRecruitment / billableRemainderAgorot / the cash-flow engine /
// תמונת מצב), the Paperless rule (a placement charge still needs a candidate number), with-candidate placement unchanged,
// and the dialog's disabled states (source-level contract: the inputs carry `disabled={noCandidate}`).
import { writeFileSync, unlinkSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r76-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const entry = resolve('src/lib/__r76_entry.ts')
writeFileSync(entry, [
  "export * from './dealEvents'",
  "export * from './paperlessBill'",
  "export { isOpenRecruitment, billableRemainderAgorot, isTreeEvent, dealHasCandidate, isAdvanceEvent, isPlacementEvent } from './finance'",
  "export { buildCashflow, DEFAULT_SETTINGS } from './cashflow'",
  "export { buildPicture } from './statusPicture'",
].join('\n') + '\n')
const file = `${tmp}/r76.bundle.mjs`
const stubPlugin = { name: 'stub-supabase', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, plugins: [stubPlugin], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }

// ── predicates ──
check('candidate = name (column)', M.dealHasCandidate({ candidate_name: 'דנה' }), true)
check('candidate = name (custom_fields)', M.dealHasCandidate({ custom_fields: { candidate_name: 'דנה' } }), true)
check('candidate = number only', M.dealHasCandidate({ custom_fields: { candidate_number: '77' } }), true)
check('blank name / blank number → no candidate', M.dealHasCandidate({ candidate_name: '  ', custom_fields: { candidate_number: '', candidate_name: null } }), false)
check('advance event: advance_applied > 0', M.isAdvanceEvent({ advance_applied: 5000, description: 'גיוס · מקדמה' }), true)
check('advance event: hand-entered "מקדמה" (גרואו QA shape, advance_applied 0)', M.isAdvanceEvent({ advance_applied: 0, description: 'מקדמה' }), true)
check('placement events: 30% / 70% / 100% / manual', ['גיוס · 30%', 'גיוס · 70%', 'השמה · 100%', 'תשלום ידני'].map((d) => M.isPlacementEvent({ advance_applied: 0, description: d })), [true, true, true, true])

// ── D1: buildDealEvents (dialog, recruiter-save-deal, preview — one engine) ──
const split = [{ percent: 30, days: 0 }, { percent: 70, days: 45 }]
const input = (o = {}) => ({
  editingId: 'tx', kind: 'service', serviceTypeName: 'גיוס', entryDate: '2026-12-10', workStartDate: null,
  custom: { salary: 45000, commission_percent: 120, position_number: '1639' }, supplierPercent: null, clientName: 'contguard',
  periodStart: null, periodEnd: null, hoursTotal: null, hourlyRate: null, paymentSplit: split,
  advanceType: 'fixed', advanceAmount: '5000', existingEvents: [], shouldReconcile: false, warrantyEndDate: null, newId: () => 'n', ...o,
})
const slim = (e) => [e.event_index, e.amount, e.billing_date, e.description]
const noCand = M.buildDealEvents(input({ workStartDate: '2026-12-10', warrantyEndDate: '2027-01-24' }))
check('new deal, start date, NO candidate → only the advance', noCand.events.map(slim), [[1, 5000, '2026-12-10', 'גיוס · מקדמה']])
check('… flagged placementBlocked', noCand.placementBlocked, true)
const noCandNoAdv = M.buildDealEvents(input({ advanceType: '', advanceAmount: '', workStartDate: '2026-12-10' }))
check('no candidate, no advance → NO event at all', noCandNoAdv.events.length, 0)
const numOnly = M.buildDealEvents(input({ workStartDate: '2026-12-10', warrantyEndDate: '2027-01-24', custom: { salary: 45000, commission_percent: 120, position_number: '1639', candidate_number: '88' } }))
check('candidate NUMBER only counts as a candidate → advance + 30/70', numOnly.events.map((e) => e.amount), [5000, 14700, 34300])
const withCand = M.buildDealEvents(input({ workStartDate: '2026-12-10', warrantyEndDate: '2027-01-24', custom: { salary: 45000, commission_percent: 120, position_number: '1639', candidate_name: 'דנה' } }))
check('with candidate + start → unchanged: advance + (fee − advance) 30/70, Σ = fee', [withCand.events.map(slim), withCand.events.reduce((s, e) => s + e.amount, 0), !!withCand.placementBlocked], [[[1, 5000, '2026-12-10', 'גיוס · דנה · מקדמה'], [2, 14700, '2026-12-10', 'גיוס · דנה · 30%'], [3, 34300, '2027-01-14', 'גיוס · דנה · 70%']], 54000, false]) // Repair 83: warranty end − 10
const plain = M.buildDealEvents(input({ advanceType: '', advanceAmount: '', workStartDate: '2027-02-01', custom: { salary: 10000, commission_percent: 100, candidate_name: 'x' } }))
check('with candidate, no advance → unchanged 30/70 of the fee', plain.events.map((e) => e.amount), [3000, 7000])

// re-save of the real contguard VP marketing shape (advance billed + 30% to_bill + 70% pending, no candidate)
const realEv = (i, amount, status, o = {}) => ({ id: 'e' + i, transaction_id: 'tx', event_index: i, amount, description: o.d ?? 'גיוס', billing_date: '2026-12-10', status, invoice_number: null, payment_date: null, receipt_number: null, advance_applied: 0, supplier_amount: 0, paperless_issue_status: null, ...o })
const vp = [realEv(1, 5000, 'billed', { d: 'גיוס · מקדמה', advance_applied: 5000, invoice_number: '10185', paperless_issue_status: 'issued' }), realEv(2, 14700, 'to_bill', { d: 'גיוס · 30%' }), realEv(3, 34300, 'pending', { d: 'גיוס · 70%' })]
const resave = M.buildDealEvents(input({ existingEvents: vp, workStartDate: '2026-12-10', warrantyEndDate: '2027-01-24' }))
const prev = M.previewSaveOutcome(vp, resave.events)
check('re-save of VP marketing (no candidate): advance kept, 30% + 70% removed', prev.map((r) => [r.event_index, r.kind]), [[1, 'keep'], [2, 'remove'], [3, 'remove']])
const recon = M.buildDealEvents(input({ existingEvents: vp, workStartDate: '2026-12-10', shouldReconcile: true, custom: { salary: 45000, final_salary: 50000, commission_percent: 120, position_number: '1639' } }))
check('final-salary reconcile path without candidate → still no placement draft', recon.events.filter((e) => !(Number(e.advance_applied) > 0)).length, 0)
const nc = M.buildDealEvents(input({ existingEvents: vp, placementNotCompleted: true }))
check('לא הושלמה carry-forward never re-inserts a placement event without a candidate', nc.events.map((e) => e.event_index), [])
const ncAdv = M.buildDealEvents(input({ existingEvents: [realEv(1, 5000, 'to_bill', { d: 'גיוס · מקדמה', advance_applied: 5000 }), realEv(2, 14700, 'pending', { d: 'גיוס · 30%' })], placementNotCompleted: true }))
check('… but carries the open advance', ncAdv.events.map((e) => e.event_index), [1])
const recruiterShape = M.buildDealEvents(input({ workStartDate: '2026-12-10', custom: { salary: 45000, commission_percent: 120, candidate_name: null } }))
check('recruiter-save-deal shape (candidate_name null) → advance only', recruiterShape.events.map((e) => e.event_index), [1])
const notGiyus = M.buildDealEvents(input({ serviceTypeName: 'הדרכה', custom: { net_invoice_amount: 3000, execution_dates: [{ date: '2026-12-20' }] } }))
check('not גיוס → rule does not apply (הדרכה event unchanged)', [notGiyus.events.length, !!notGiyus.placementBlocked], [1, false])

// ── Paperless issue / receipt: a placement charge still needs a candidate number ──
check('placement charge without candidate → blocked (issue + receipt share it)', M.missingNumbersReason({ position_number: '1639' }, '30%'), 'חסר מספר מועמד בעסקה')
check('advance without candidate → allowed', M.missingNumbersReason({ position_number: '1639' }, 'מקדמה'), null)

// ── "על העץ": isTreeEvent / isOpenRecruitment / billableRemainderAgorot ──
const g = (o = {}) => ({ service_type: 'גיוס', close_date: '2026-12-10', work_start_date: '2026-12-10', candidate_name: null, placement_status: 'active', net_invoice_amount: 54000, ...o })
const vpDeal = g()
check('to_bill 30% of a no-candidate deal = tree event', M.isTreeEvent(vp[1], vpDeal), true)
check('the issued advance is never a tree event', M.isTreeEvent(vp[0], vpDeal), false)
check('an INVOICED placement event is real (not tree)', M.isTreeEvent({ ...vp[1], status: 'billed', invoice_number: '1' }, vpDeal), false)
check('a placement event with a Paperless issue is real (not tree)', M.isTreeEvent({ ...vp[1], paperless_issue_status: 'issuing' }, vpDeal), false)
check('with a candidate → never tree', M.isTreeEvent(vp[1], g({ candidate_name: 'דנה' })), false)
check('fallen deal → never tree (Repair 40 handles it)', M.isTreeEvent(vp[1], g({ placement_status: 'not_completed' })), false)
check('open: start + close + no candidate, only the advance billed → OPEN (Repair 76 arm)', M.isOpenRecruitment(vpDeal, null, [vp[0]]), true)
check('… without events the Repair 65 predicate is unchanged (start date → not open)', M.isOpenRecruitment(vpDeal), false)
check('historic: no candidate, a PAID placement event → filled (שבט הנובה shape)', M.isOpenRecruitment(g(), null, [{ status: 'paid', description: 'השמה · 100%', advance_applied: 0 }]), false)
check('with candidate → filled', M.isOpenRecruitment(g({ candidate_name: 'דנה' }), null, [vp[0]]), false)
check('billableRemainder of VP marketing = 0 (על העץ, not "טרם חויב")', M.billableRemainderAgorot(vpDeal, vp), 0)
check('billableRemainder of a filled deal is unchanged', M.billableRemainderAgorot(g({ candidate_name: 'דנה' }), [{ amount: 5000, status: 'billed', advance_applied: 5000 }]), 4900000)

// ── engines: dashboard + /cashflow count only the advance; the ₪49,000 lives in "בתהליך גיוס" ──
const today = '2026-12-13'
const deal = { id: 'tx', client_id: 'c1', client_name: 'contguard', net_invoice_amount: 54000, placement_status: 'active', needs_approval: false, approved_at: '2026-12-10', position_name: 'VP marketing', candidate_name: null, service_type: 'גיוס', service_type_id: null, close_date: '2026-12-10', work_start_date: '2026-12-10', entry_date: '2026-12-10', kind: 'service', custom_fields: { position_number: '1639' } }
const cev = (e, o = {}) => ({ id: e.id, transaction_id: 'tx', event_index: e.event_index, amount: e.amount, status: e.status, description: e.description, invoice_number: e.invoice_number, invoice_date: e.invoice_number ? '2026-12-13' : null, due_date: e.invoice_number ? '2026-12-31' : null, billing_date: e.billing_date, payment_date: null, advance_applied: e.advance_applied, paperless_issue_status: e.paperless_issue_status, supplier_amount: 0, receipt_number: null, cancelled_reason: null, ...o })
const events = vp.map((e) => cev(e))
const cf = M.buildCashflow({ today, settings: M.DEFAULT_SETTINGS, events, deals: [deal], clients: [{ id: 'c1', name: 'contguard', payment_terms: 'שוטף+30' }], bonuses: [], expenses: [], includeOverdue: true, includePlanned: true, includePrivate: true, balances: [{ id: 'b', as_of: today, amount_agorot: 0, note: null }] })
const dec = cf.months.find((m) => m.key === '2026-12')
check('/cashflow December: only the advance ₪5,900 incl. VAT, due 31/12/2026', dec.invoiced.map((l) => [l.id, l.amount, l.date]), [['invoiced:e1', 590000, '2026-12-31']])
check('/cashflow: no planned line from the 30% / 70%', cf.months.flatMap((m) => m.planned).map((l) => l.id), [])
check('/cashflow: the ₪49,000 remainder → "בתהליך גיוס" only (₪57,820 incl. VAT)', cf.pipeline.map((l) => [l.dealId, l.net, l.amount]), [['tx', 4900000, 5782000]])
check('/cashflow: nothing in "ללא מועד"', cf.unplaced.map((l) => l.id), [])
const pic = M.buildPicture({ events, deals: [deal], serviceNameById: new Map(), clients: [{ id: 'c1', name: 'contguard', hourly_rate: null }], hours: [], today })
check('dashboard בפירעון = the advance only (₪5,000 before VAT)', [pic.row2.total, pic.row2.items.map((i) => i.id)], [500000, ['e1']])
check('dashboard באיחור = nothing', pic.row3.total, 0)
check('dashboard לחייב עכשיו = nothing (the 30% is on the tree)', pic.row4 ? (pic.row4.items ?? pic.row4).length ?? 0 : 0, 0)
check('dashboard row 6 lists VP marketing as open', pic.row6.open.map((i) => i.dealId), ['tx'])
// with a candidate the very same events are real
const filledDeal = { ...deal, candidate_name: 'דנה' }
const cf2 = M.buildCashflow({ today, settings: M.DEFAULT_SETTINGS, events, deals: [filledDeal], clients: [{ id: 'c1', name: 'contguard', payment_terms: 'שוטף+30' }], bonuses: [], expenses: [], includeOverdue: true, includePlanned: true, includePrivate: true, balances: [{ id: 'b', as_of: today, amount_agorot: 0, note: null }] })
check('with a candidate: 30% + 70% are planned inflows again, no pipeline', [cf2.months.flatMap((m) => m.planned).map((l) => l.id).sort(), cf2.pipeline.length], [['planned:e2', 'planned:e3'], 0])

// ── dialog contract (source-level): the two date fields are disabled without a candidate; hint + tree line exist ──
const src = readFileSync('src/components/TransactionDialog.tsx', 'utf8')
check('dialog: start date input disabled={noCandidate}', /data-testid="work-start-input"\s+disabled=\{noCandidate\}/.test(src), true)
check('dialog: warranty input disabled={noCandidate}', /data-testid="warranty-end-input"\s+disabled=\{noCandidate\}/.test(src), true)
check('dialog: hint text', src.includes("'יוזנו כשיש מועמד — תחילת העבודה על המשרה = תאריך פתיחה'"), true)
check('dialog: read-only remainder line', src.includes('יתרה על העץ: {fmt(fee.remainder)} — תחויב באיוש'), true)
check('dialog: noCandidate uses the shared rule', src.includes('!dealHasCandidate({ custom_fields: state.custom })'), true)
check('dialog: close date input is NOT disabled by the rule', /<Label>תאריך סגירה<\/Label>\s+<DateInput\s+value=\{state\.close_date/.test(src), true)

// ── DB guard: the migration encodes the same rule ──
const mig = readFileSync('supabase/migrations/20261213_repair76_no_candidate_no_placement.sql', 'utf8')
check('migration: trigger before insert or update on billing_events', /create trigger trg_billing_events_no_candidate_placement\s+before insert or update on public\.billing_events/.test(mig), true)
check('migration: candidate = name | custom name | number', mig.includes("p_custom->>'candidate_number'") && mig.includes("p_custom->>'candidate_name'"), true)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
