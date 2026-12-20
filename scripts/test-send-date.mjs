// Repair 83 — unit tests: recommended send date (= planned billing_date) + the Transactions "שכר" column.
//   npm run test:send-date
// Warranty end compute (dialog source contract), the −10 rule, the first split by the agreement, the clamp to ≥ first
// payment / start, billed/paid untouched (reconcile + the save preview), single-entry guarantee-tied agreements,
// the advance unchanged, texts (tooltip / countdown / confirm line), eventSplitIndex, and dealSalaryDisplay.
import { writeFileSync, unlinkSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r83-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const entry = resolve('src/lib/__r83_entry.ts')
writeFileSync(entry, [
  "export * from './dealEvents'",
  "export * from './sendDate'",
  "export { generateServiceBillingEvents, reconcileFinalSalaryBillingEvents, splitSendPlan, guaranteeTiedSplitIndex, eventSplitIndex, daysBetween, addDays } from './billingEvents'",
  "export { dealSalaryDisplay } from './finance'",
].join('\n') + '\n')
const file = `${tmp}/r83.bundle.mjs`
const stubPlugin = { name: 'stub-supabase', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, plugins: [stubPlugin], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }

const S3070 = [{ percent: 30, days: 0 }, { percent: 70, days: 60 }]
const S3070_30 = [{ percent: 30, days: 30 }, { percent: 70, days: 60 }]
const gen = (o = {}) => M.generateServiceBillingEvents({
  transactionId: 't', salary: 10000, commissionPercent: 100, workStartDate: '2027-01-01', paymentSplit: S3070,
  advanceAmount: 0, supplierPercent: 0, candidateName: 'דנה', serviceType: 'גיוס', advanceBillingDate: '2026-12-01',
  warrantyEndDate: '2027-03-02', warrantyDays: 60, ...o,
})
const dates = (evs) => evs.map((e) => [e.description, e.billing_date])

// ── the rule ──
check('30/70: first split by the agreement (start + 0), guarantee split = warranty end − 10',
  dates(gen()), [['גיוס · דנה · 30%', '2027-01-01'], ['גיוס · דנה · 70%', '2027-02-20']])
check('30/70 with days 30: first = start + 30 (no −10), last = warranty − 10',
  dates(gen({ paymentSplit: S3070_30 })), [['גיוס · דנה · 30%', '2027-01-31'], ['גיוס · דנה · 70%', '2027-02-20']])
check('the guarantee date crosses a month/year boundary correctly (warranty 2027-01-05 → 2026-12-26)',
  gen({ workStartDate: '2026-11-06', warrantyEndDate: '2027-01-05' })[1].billing_date, '2026-12-26')
check('no warranty date → unchanged: start + days',
  dates(gen({ warrantyEndDate: null })), [['גיוס · דנה · 30%', '2027-01-01'], ['גיוס · דנה · 70%', '2027-03-02']])
check('malformed warranty (22056-10-31) → unchanged formula',
  gen({ warrantyEndDate: '22056-10-31' })[1].billing_date, '2027-03-02')
check('warranty before the start → unchanged formula (Repair 40 condition kept)',
  gen({ warrantyEndDate: '2026-12-01' })[1].billing_date, '2027-03-02')
check('last entry days = 0 → not guarantee-tied (start + 0)',
  gen({ paymentSplit: [{ percent: 50, days: 0 }, { percent: 50, days: 0 }] })[1].billing_date, '2027-01-01')
check('the manually-edited warranty end drives the date (override kept): 2027-04-01 → 2027-03-22',
  gen({ warrantyEndDate: '2027-04-01' })[1].billing_date, '2027-03-22')

// ── clamp ──
const cl = M.splitSendPlan({ split: S3070_30, splitIndex: 1, workStartDate: '2027-01-01', warrantyEndDate: '2027-02-05', warrantyDays: 60 })
check('clamp: warranty − 10 (2027-01-26) before the first payment (2027-01-31) → first payment + flagged', [cl.date, cl.clamped, cl.basis], ['2027-01-31', true, 'guarantee'])
const cl2 = M.splitSendPlan({ split: S3070, splitIndex: 1, workStartDate: '2027-01-01', warrantyEndDate: '2027-01-05', warrantyDays: 60 })
check('clamp: warranty − 10 before the start → the start + flagged', [cl2.date, cl2.clamped], ['2027-01-01', true])
const cl3 = M.splitSendPlan({ split: [{ percent: 100, days: 60 }], splitIndex: 0, workStartDate: '2027-01-01', warrantyEndDate: '2027-01-08', warrantyDays: 60 })
check('clamp single-entry: → the start', [cl3.date, cl3.clamped], ['2027-01-01', true])
check('no clamp on the normal case', M.splitSendPlan({ split: S3070, splitIndex: 1, workStartDate: '2027-01-01', warrantyEndDate: '2027-03-02', warrantyDays: 60 }).clamped, false)

// ── single-entry agreements ──
check('single entry days = warranty_days (ניוטון 100% / 60) → guarantee-tied: warranty − 10',
  gen({ paymentSplit: [{ percent: 100, days: 60 }] }).map((e) => e.billing_date), ['2027-02-20'])
check('single entry days ≠ warranty_days → by the agreement (start + 30)',
  gen({ paymentSplit: [{ percent: 100, days: 30 }] }).map((e) => e.billing_date), ['2027-01-31'])
check('single entry, client warranty_days unknown → by the agreement',
  gen({ paymentSplit: [{ percent: 100, days: 60 }], warrantyDays: null }).map((e) => e.billing_date), ['2027-03-02'])
check('empty split (100% at start) → unchanged', gen({ paymentSplit: [] }).map((e) => e.billing_date), ['2027-01-01'])
check('guaranteeTiedSplitIndex: multi / single= / single≠ / days 0', [
  M.guaranteeTiedSplitIndex(S3070, null), M.guaranteeTiedSplitIndex([{ percent: 100, days: 60 }], 60),
  M.guaranteeTiedSplitIndex([{ percent: 100, days: 60 }], 45), M.guaranteeTiedSplitIndex([{ percent: 100, days: 0 }], 0)], [1, 0, -1, -1])

// ── the advance is unchanged ──
const adv = gen({ advanceAmount: 2000 })
check('advance: entry_date, amounts unchanged; splits shift index; guarantee split still −10',
  adv.map((e) => [e.event_index, e.amount, e.billing_date]), [[1, 2000, '2026-12-01'], [2, 2400, '2027-01-01'], [3, 5600, '2027-02-20']])
check('advance only (no start) → just the advance on entry_date', gen({ workStartDate: null, advanceAmount: 2000 }).map((e) => e.billing_date), ['2026-12-01'])

// ── billed / paid / cancelled never move ──
const ev = (i, status, o = {}) => ({ id: 'e' + i, transaction_id: 't', event_index: i, amount: i === 1 ? 3000 : 7000, description: `גיוס · דנה · ${i === 1 ? 30 : 70}%`, billing_date: i === 1 ? '2027-01-01' : '2027-03-02', status, invoice_number: status === 'billed' || status === 'paid' ? '1' : null, payment_date: null, receipt_number: status === 'paid' ? '2' : null, advance_applied: 0, supplier_amount: 0, paperless_issue_status: null, ...o })
const rec = M.reconcileFinalSalaryBillingEvents({ transactionId: 't', existingEvents: [ev(1, 'paid'), ev(2, 'pending')], finalSalary: 12000, commissionPercent: 100, workStartDate: '2027-01-01', paymentSplit: S3070, advanceAmount: 0, supplierPercent: 0, candidateName: 'דנה', serviceType: 'גיוס', warrantyEndDate: '2027-03-02', warrantyDays: 60 })
check('reconcile: paid #1 untouched (not re-emitted), open #2 → warranty − 10', rec.toUpsert.map((e) => [e.event_index, e.billing_date, e.amount]), [[2, '2027-02-20', 9000]])
const rec2 = M.reconcileFinalSalaryBillingEvents({ transactionId: 't', existingEvents: [ev(1, 'billed'), ev(2, 'billed')], finalSalary: 10000, commissionPercent: 100, workStartDate: '2027-01-01', paymentSplit: S3070, advanceAmount: 0, supplierPercent: 0, candidateName: 'דנה', serviceType: 'גיוס', warrantyEndDate: '2027-03-02', warrantyDays: 60 })
check('reconcile: both billed → nothing regenerated (dates stay)', rec2.toUpsert.length, 0)
const input = (o = {}) => ({ editingId: 't', kind: 'service', serviceTypeName: 'גיוס', entryDate: '2026-12-01', workStartDate: '2027-01-01',
  custom: { salary: 10000, commission_percent: 100, candidate_name: 'דנה' }, supplierPercent: null, clientName: 'x', periodStart: null, periodEnd: null,
  hoursTotal: null, hourlyRate: null, paymentSplit: S3070, advanceType: '', advanceAmount: '', existingEvents: [], shouldReconcile: false,
  warrantyEndDate: '2027-03-02', warrantyDays: 60, newId: () => 'n', ...o })
const built = M.buildDealEvents(input())
check('buildDealEvents (dialog + recruiter-save-deal engine): −10 applied', built.events.map((e) => e.billing_date), ['2027-01-01', '2027-02-20'])
const prev = M.previewSaveOutcome([ev(1, 'paid'), ev(2, 'billed')], built.events)
check('save preview: billed/paid rows are kept as is (the RPC never touches them)', prev.map((r) => [r.event_index, r.kind]), [[1, 'keep'], [2, 'keep']])
check('non-גיוס service → warranty ignored (unchanged)', M.buildDealEvents(input({ serviceTypeName: 'הדרכה', custom: { salary: 10000, commission_percent: 100, candidate_name: 'דנה', price: 0 } })).events.map((e) => e.billing_date).includes('2027-02-20'), false)

// ── eventSplitIndex / eventSendPlan (display) ──
const stored = [ev(1, 'billed'), ev(2, 'pending')]
check('eventSplitIndex: 30% → 0, 70% → 1', stored.map((e) => M.eventSplitIndex(e, stored, S3070)), [0, 1])
const withAdv = [{ event_index: 1, description: 'גיוס · דנה · מקדמה', advance_applied: 2000 }, { event_index: 2, description: 'גיוס · דנה · 30%', advance_applied: 0 }, { event_index: 3, description: 'גיוס · דנה · 70%', advance_applied: 0 }, { event_index: 4, description: 'תשלום ידני', advance_applied: 0 }]
check('eventSplitIndex with advance: advance −1, 30% 0, 70% 1, manual −1', withAdv.map((e) => M.eventSplitIndex(e, withAdv, S3070)), [-1, 0, 1, -1])
const deal = { work_start_date: '2027-01-01', warranty_end_date: '2027-03-02' }
check('eventSendPlan: first by agreement, last by guarantee',
  stored.map((e) => { const p = M.eventSendPlan(e, stored, deal, S3070, 60, true); return [p.basis, p.date] }), [['agreement', '2027-01-01'], ['guarantee', '2027-02-20']])
check('eventSendPlan: not גיוס / no start / cancelled → null', [
  M.eventSendPlan(stored[1], stored, deal, S3070, 60, false), M.eventSendPlan(stored[1], stored, { ...deal, work_start_date: null }, S3070, 60, true),
  M.eventSendPlan({ ...stored[1], status: 'cancelled' }, stored, deal, S3070, 60, true)], [null, null, null])

// ── texts ──
const g = M.splitSendPlan({ split: S3070, splitIndex: 1, workStartDate: '2027-01-01', warrantyEndDate: '2027-03-02', warrantyDays: 60 })
const a = M.splitSendPlan({ split: S3070_30, splitIndex: 0, workStartDate: '2027-01-01', warrantyEndDate: '2027-03-02', warrantyDays: 60 })
check('label', M.recommendedLabel(g), 'מומלץ לשליחה: 20/02/2027')
check('tooltip: first payment', M.sendPlanTooltip(a), 'לפי ההסכם: 30 ימים מתחילת העבודה')
check('tooltip: guarantee payment', M.sendPlanTooltip(g), '10 ימים לפני תום האחריות (02/03/2027)')
check('tooltip: clamped adds the note', M.sendPlanTooltip(cl).endsWith('הוקדם מדי, נקבע לפי התשלום הראשון / תחילת העבודה'), true)
check('countdown: future / 1 / today / past / past 1 / none', [
  M.warrantyCountdown('2027-01-05', '2026-12-20'), M.warrantyCountdown('2026-12-21', '2026-12-20'), M.warrantyCountdown('2026-12-20', '2026-12-20'),
  M.warrantyCountdown('2026-12-10', '2026-12-20'), M.warrantyCountdown('2026-12-19', '2026-12-20'), M.warrantyCountdown(null, '2026-12-20')],
  ['נותרו 16 ימים', 'נותר יום אחד', 'מסתיימת היום', 'הסתיימה לפני 10 ימים', 'הסתיימה לפני יום אחד', null])
check('confirm line', M.warrantyConfirmLine('2027-01-05', '2026-12-20'), 'תום אחריות: 05/01/2027 (בעוד 16 ימים)')
check('within warranty: today < end only', [M.isWithinWarranty('2026-12-21', '2026-12-20'), M.isWithinWarranty('2026-12-20', '2026-12-20'), M.isWithinWarranty(null, '2026-12-20')], [true, false, false])
check('daysBetween across DST (2027-03-20 → 2027-04-05)', M.daysBetween('2027-03-20', '2027-04-05'), 16)

// ── warranty end is computed by the system (dialog contract: start + client warranty_days, recompute on change) ──
const dlg = readFileSync('src/components/TransactionDialog.tsx', 'utf8')
check('dialog recomputes warranty = start + client.warranty_days (effect on start / warranty days change)',
  /addDays\(s\.work_start_date, selectedClient\.warranty_days\)/.test(dlg) && /state\.work_start_date,\s*selectedClient\?\.warranty_days,/.test(dlg), true)
check('dialog passes warrantyDays to the engine (save + preview + generate button)', (dlg.match(/warrantyDays:/g) ?? []).length, 3)
check('addDays(start, warranty_days): 2027-01-01 + 60 = 2027-03-02', M.addDays('2027-01-01', 60), '2027-03-02')

// ── שכר column ──
const tx = (o) => ({ kind: 'service', salary: 15000, custom_fields: {}, ...o })
check('גיוס with final salary → the final salary', M.dealSalaryDisplay(tx({ custom_fields: { final_salary: 16500 } }), true), { value: 16500, estimated: false })
check('גיוס without final, with expected → expected, estimated', M.dealSalaryDisplay(tx({}), true), { value: 15000, estimated: true })
check('גיוס, expected only in custom_fields', M.dealSalaryDisplay(tx({ salary: null, custom_fields: { salary: '12000' } }), true), { value: 12000, estimated: true })
check('גיוס, final as string, salary null (e.g. 495a65ce shape)', M.dealSalaryDisplay(tx({ salary: null, custom_fields: { final_salary: '23000' } }), true), { value: 23000, estimated: false })
check('גיוס, nothing → —', M.dealSalaryDisplay(tx({ salary: null }), true), { value: null, estimated: false })
check('non-גיוס service → the stored salary, unchanged', M.dealSalaryDisplay(tx({ custom_fields: { final_salary: 99 } }), false), { value: 15000, estimated: false })
check('hours deal → —', M.dealSalaryDisplay(tx({ kind: 'time_period' }), true), { value: null, estimated: false })
const rows = [tx({ salary: 9000 }), tx({ custom_fields: { final_salary: 20000 } }), tx({ salary: null })]
check('sort key = displayed value (desc)', rows.map((r) => M.dealSalaryDisplay(r, true).value).sort((x, y) => (y ?? -1) - (x ?? -1)), [20000, 9000, null])
const txSrc = readFileSync('src/pages/Transactions.tsx', 'utf8')
check('Transactions: getSortValue salary → dealSalaryDisplay, footer does not sum salary', /key === 'salary' \? dealSalaryDisplay/.test(txSrc) && !/salary.*reduce|reduce.*salary/.test(txSrc), true)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
