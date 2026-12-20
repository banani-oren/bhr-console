// Repair 74 — unit tests: an advance (מקדמה) deal for an unfilled position.   npm run test:advance-deal
// billEligibility / receiptEligibility (advance needs no candidate; placement still does), the advance save (fixed
// advance without a salary, the deal's own advance persisted), the live preview, and the "על העץ" remainder.
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r74-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const entry = resolve('src/lib/__r74_entry.ts')
writeFileSync(entry, "export * from './paperlessBill'\nexport { receiptEligibility } from './paperlessReceipt'\nexport * from './dealEvents'\nexport { resolveAdvanceAmount, generateServiceBillingEvents } from './billingEvents'\nexport { isOpenRecruitment, billableRemainderAgorot, ungeneratedRemainderAgorot, txIncome } from './finance'\n")
const file = `${tmp}/r74.bundle.mjs`
const stubPlugin = { name: 'stub-supabase', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, plugins: [stubPlugin], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }

// ── billEligibility ──
const deal = (cf) => ({ service_type: 'גיוס', needs_approval: false, approved_at: '2026-12-13', custom_fields: cf })
const ev = (o = {}) => ({ status: 'to_bill', invoice_number: null, amount: 5000, paperless_issue_status: null, ...o })
const base = { isAdmin: true, serviceName: 'גיוס', clientPaperlessId: 'usbhs47l17' }
const adv = M.billEligibility({ ...base, event: ev(), deal: deal({ position_number: '1639' }), chargeType: 'מקדמה' })
check('advance without candidate → ok', adv.ok, true)
check('advance item line = position only, never a candidate', adv.itemLine, 'גיוס · משרה 1639 · מקדמה')
check('advance candidateNumber = null', adv.candidateNumber, null)
const advEmptyCand = M.billEligibility({ ...base, event: ev(), deal: deal({ position_number: '1633', candidate_number: '' }), chargeType: 'מקדמה' })
check('advance with empty candidate string (VP Ops shape) → ok', [advEmptyCand.ok, advEmptyCand.itemLine], [true, 'גיוס · משרה 1633 · מקדמה'])
const advWithCand = M.billEligibility({ ...base, event: ev(), deal: deal({ position_number: '1639', candidate_number: '77' }), chargeType: 'מקדמה' })
check('advance with a candidate keeps the old line', advWithCand.itemLine, 'גיוס · משרה 1639 · מועמד 77 · מקדמה')
const advNoPos = M.billEligibility({ ...base, event: ev(), deal: deal({}), chargeType: 'מקדמה' })
check('advance still needs the position number', [advNoPos.ok, advNoPos.reason], [false, 'חסר מספר משרה בעסקה'])
const pl = M.billEligibility({ ...base, event: ev({ amount: 16200 }), deal: deal({ position_number: '1639' }), chargeType: '30%' })
check('placement without candidate → still blocked', [pl.ok, pl.reason], [false, 'חסר מספר מועמד בעסקה'])
const pl2 = M.billEligibility({ ...base, event: ev({ amount: 16200 }), deal: deal({ position_number: '1639', candidate_number: '88' }), chargeType: '30%' })
check('placement with candidate → unchanged line', [pl2.ok, pl2.itemLine], [true, 'גיוס · משרה 1639 · מועמד 88 · 30%'])
check('placement without both numbers → unchanged reason', M.billEligibility({ ...base, event: ev(), deal: deal({}), chargeType: '70%' }).reason, 'חסר מספר משרה ומספר מועמד בעסקה')
check('advance ₪0 → bad_amount', M.billEligibility({ ...base, event: ev({ amount: 0 }), deal: deal({ position_number: '1639' }), chargeType: 'מקדמה' }).code, 'bad_amount')
check('advance unlinked client → unlinked', M.billEligibility({ ...base, clientPaperlessId: null, event: ev(), deal: deal({ position_number: '1639' }), chargeType: 'מקדמה' }).code, 'unlinked')
check('advance not admin → not_admin', M.billEligibility({ ...base, isAdmin: false, event: ev(), deal: deal({ position_number: '1639' }), chargeType: 'מקדמה' }).code, 'not_admin')
check('advance already invoiced → has_invoice', M.billEligibility({ ...base, event: ev({ invoice_number: '10190' }), deal: deal({ position_number: '1639' }), chargeType: 'מקדמה' }).code, 'has_invoice')
check('advance cancelled → cancelled', M.billEligibility({ ...base, event: ev({ status: 'cancelled' }), deal: deal({ position_number: '1639' }), chargeType: 'מקדמה' }).code, 'cancelled')
check('chargeTypeOf(advance event) = מקדמה', M.chargeTypeOf({ amount: 5000, advance_applied: 5000 }, [{ amount: 5000, advance_applied: 5000 }]), 'מקדמה')
check('dealItemLine: advance, no candidate', M.dealItemLine({ position_number: '1639' }, 'מקדמה'), 'גיוס · משרה 1639 · מקדמה')
check('dealItemLine: placement, no candidate → empty', M.dealItemLine({ position_number: '1639' }, '30%'), '')

// ── receiptEligibility: the same exemption only for an advance event ──
const rbase = { isAdmin: true, serviceName: 'גיוס', clientPaperlessId: 'x', today: '2026-12-13' }
const rev = { status: 'billed', invoice_number: '10190', receipt_number: null, amount: 5000, payment_date: '2026-12-12', paperless_receipt_status: null }
check('receipt of an advance without candidate → ok', M.receiptEligibility({ ...rbase, event: rev, deal: deal({ position_number: '1639' }), chargeType: 'מקדמה' }).ok, true)
check('receipt of a placement without candidate → blocked', M.receiptEligibility({ ...rbase, event: rev, deal: deal({ position_number: '1639' }), chargeType: '70%' }).reason, 'חסר מספר מועמד בעסקה')

// ── advance amount + save ──
check('fixed ₪5,000, no salary → ₪5,000 (Oren\'s failure: was ₪0)', M.resolveAdvanceAmount('fixed', 5000, 0, 120), 5000)
check('fixed ₪5,000, salary 45,000 @120% → ₪5,000', M.resolveAdvanceAmount('fixed', 5000, 45000, 120), 5000)
check('fixed above the fee is still capped once the fee is known', M.resolveAdvanceAmount('fixed', 9000, 5000, 100), 5000)
check('percent, no salary → 0', M.resolveAdvanceAmount('percent', 30, 0, 100), 0)
check('percent unchanged (Oren 2026-08-22 example)', M.resolveAdvanceAmount('percent', 30, 10000, 75), 2250)
const contguard = { advance_type: 'fixed', advance_amount: 5000, payment_split_json: [{ days: 0, percent: 30 }, { days: 45, percent: 70 }] }
check('client default advance is pre-selected', M.effectiveDealAdvance({}, contguard), { type: 'fixed', amount: '5000', overridden: false })
check('the deal\'s own advance wins', M.effectiveDealAdvance({ advance_type: 'fixed', advance_amount: 4000 }, contguard), { type: 'fixed', amount: '4000', overridden: true })
check('"ללא מקדמה" for this deal is kept', M.effectiveDealAdvance({ advance_type: 'none', advance_amount: null }, contguard), { type: '', amount: '', overridden: true })
check('advanceCustomFields fixed', M.advanceCustomFields('fixed', '5000'), { advance_type: 'fixed', advance_amount: 5000 })
check('advanceCustomFields none', M.advanceCustomFields('', ''), { advance_type: 'none', advance_amount: null })
check('round trip: saved custom → reopened override', M.dealAdvanceOverride(M.advanceCustomFields('fixed', '5000')), { type: 'fixed', amount: '5000', overridden: true })

const input = (o = {}) => ({
  editingId: 'tx', kind: 'service', serviceTypeName: 'גיוס', entryDate: '2026-12-10', workStartDate: null,
  custom: { salary: 45000, commission_percent: 120, position_number: '1639' }, supplierPercent: null, clientName: 'contguard',
  periodStart: null, periodEnd: null, hoursTotal: null, hourlyRate: null, paymentSplit: contguard.payment_split_json,
  advanceType: 'fixed', advanceAmount: '5000', existingEvents: [], shouldReconcile: false, warrantyEndDate: null, newId: () => 'n', ...o,
})
const slim = (e) => ({ i: e.event_index, amount: e.amount, date: e.billing_date, adv: e.advance_applied, d: e.description })
const a1 = M.buildDealEvents(input())
check('advance deal, no start date → ONE event: מקדמה ₪5,000 dated תאריך פתיחה', a1.events.map(slim), [{ i: 1, amount: 5000, date: '2026-12-10', adv: 5000, d: 'גיוס · מקדמה' }])
check('… and the save flips it to to_bill (shouldGenerateEvents)', a1.shouldGenerateEvents, true)
const a0 = M.buildDealEvents(input({ custom: { commission_percent: 120 } }))
check('advance deal with NO salary still gets the ₪5,000 advance', a0.events.map(slim), [{ i: 1, amount: 5000, date: '2026-12-10', adv: 5000, d: 'גיוס · מקדמה' }])
const a2 = M.buildDealEvents(input({ workStartDate: '2027-02-01', warrantyEndDate: '2027-03-18', custom: { salary: 45000, commission_percent: 120, candidate_name: 'מועמד', position_number: '1639' } }))
check('candidate + start later → advance + (fee − advance) split 30/70', a2.events.map((e) => [e.event_index, e.amount, e.billing_date]), [[1, 5000, '2026-12-10'], [2, 14700, '2027-02-01'], [3, 34300, '2027-03-08']]) // Repair 83: warranty end − 10
check('Σ = the full fee ₪54,000', a2.events.reduce((s, e) => s + e.amount, 0), 54000)
const p1 = M.buildDealEvents(input({ advanceType: '', advanceAmount: '', workStartDate: '2027-02-01', custom: { salary: 45000, commission_percent: 120, candidate_name: 'x' } }))
check('placement without advance — unchanged (30/70 of the fee)', p1.events.map((e) => e.amount), [16200, 37800])

// ── live preview (D4) ──
const ex = (i, amount, status = 'pending', o = {}) => ({ id: 'e' + i, transaction_id: 'tx', event_index: i, amount, description: 'גיוס · ' + (i === 1 ? '30%' : '70%'), billing_date: '2026-12-10', status, invoice_number: null, payment_date: null, receipt_number: null, advance_applied: 0, supplier_amount: 0, paperless_issue_status: null, ...o })
const oren = [ex(1, 0, 'to_bill'), ex(2, 0)]
const prev = M.previewSaveOutcome(oren, M.buildDealEvents(input({ existingEvents: oren })).events)
check('Oren\'s deal: the ₪0 30% row becomes the ₪5,000 advance, the 70% row is removed', prev.map((r) => [r.event_index, r.kind, r.amount, r.advance]), [[1, 'update', 5000, true], [2, 'remove', 0, false]])
// Repair 76 (Oren 2026-12-13): a start date WITHOUT a candidate creates no placement events (this exact typing brought
// the 30% ₪14,700 / 70% ₪34,300 back on contguard VP marketing) — only the advance survives the save.
const typed = M.previewSaveOutcome(oren, M.buildDealEvents(input({ existingEvents: oren, workStartDate: '2026-12-10', warrantyEndDate: '2027-01-24' })).events)
check('typing a start date with NO candidate → only the advance (Repair 76)', typed.map((r) => [r.event_index, r.kind, r.amount]), [[1, 'update', 5000], [2, 'remove', 0]])
const typedCand = M.previewSaveOutcome(oren, M.buildDealEvents(input({ existingEvents: oren, workStartDate: '2026-12-10', warrantyEndDate: '2027-01-24', custom: { salary: 45000, commission_percent: 120, candidate_name: 'מועמד', position_number: '1639' } })).events)
check('typing a salary with a start date + candidate re-amounts the rows live', typedCand.map((r) => [r.event_index, r.kind, r.amount]), [[1, 'update', 5000], [2, 'update', 14700], [3, 'add', 34300]])
const billed = [ex(1, 5000, 'billed', { invoice_number: '10181', advance_applied: 5000 })]
const keep = M.previewSaveOutcome(billed, M.buildDealEvents(input({ existingEvents: billed })).events)
check('a billed advance is kept, never duplicated', keep.map((r) => [r.event_index, r.kind, r.amount]), [[1, 'keep', 5000]])
const issuing = [ex(1, 5000, 'to_bill', { paperless_issue_status: 'issuing', advance_applied: 5000 })]
check('an event in Paperless issue is kept', M.previewSaveOutcome(issuing, [{ ...ex(1, 6000), advance_applied: 6000 }]).map((r) => r.kind), ['keep'])
check('new deal: everything is "add"', M.previewSaveOutcome([], a1.events).map((r) => [r.kind, r.amount]), [['add', 5000]])
check('feePreview: 45,000 @120% − ₪5,000 advance', M.feePreview({ salary: 45000, finalSalary: 0, commissionPct: 120, isGiyus: true, advanceType: 'fixed', advanceAmount: '5000' }), { fee: 54000, advance: 5000, remainder: 49000 })
check('feePreview: no salary yet', M.feePreview({ salary: 0, finalSalary: 0, commissionPct: 120, isGiyus: true, advanceType: 'fixed', advanceAmount: '5000' }), { fee: null, advance: 5000, remainder: null })

// ── "על העץ" remainder ──
const vpm = { service_type: 'גיוס', close_date: null, candidate_name: null, work_start_date: null, placement_status: 'active', net_invoice_amount: 54000 }
const evs = [{ amount: 5000, status: 'to_bill' }]
check('advance deal is an open recruitment', M.isOpenRecruitment(vpm, 'גיוס'), true)
check('its remainder is NOT billable (not in יתרות / דוחות חיוב)', M.billableRemainderAgorot(vpm, evs, 'גיוס'), 0)
check('the pipeline remainder = fee − advance = ₪49,000', M.ungeneratedRemainderAgorot(vpm, evs), 4900000)
check('הכנסה of the deal = the expected fee ₪54,000 (never ₪0 with a salary)', M.txIncome(vpm), 54000)
check('once filled (candidate + start) it is no longer open', M.isOpenRecruitment({ ...vpm, candidate_name: 'x', work_start_date: '2027-02-01', close_date: '2027-01-20' }, 'גיוס'), false)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
