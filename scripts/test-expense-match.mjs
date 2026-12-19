// Repair 69 — unit tests of src/lib/expenseMatch.ts + paperlessExpenses.ts (synthetic [TEST-R69] data only).
//   npm run test:expense-match
import { M } from './r69/bundle.mjs'
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }
let n = 0
const mv = (o) => ({ id: o.id ?? `m${++n}`, source: o.src ?? 'max', account_ref: '9001', txn_date: o.d, charge_date: o.c ?? o.d, description: o.desc ?? 'TEST SHOP', merchant_norm: o.mn ?? (o.desc ?? 'test shop').toLowerCase(), amount: o.a, kind: o.kind ?? 'spend', category: o.cat ?? 'מנויים ותוכנה', original_currency: o.fx ?? null })
const ex = (o) => ({ id: o.id ?? `e${++n}`, doc_date: o.d, supplier: o.s ?? 'Test Shop Ltd', doc_number: o.no ?? '1', account_name: 'משרדיות', amount_total: o.a, vat: o.vat ?? Math.round(o.a * 18 / 118), removed_at: o.removed ?? null })
const run = (movements, expenses, decisions = [], aliases = [], coveredMonths = null) => M.reconcileExpenses({ movements, expenses, decisions, aliases, coveredMonths })
const st = (r) => Object.fromEntries(r.movements.map((x) => [x.m.id, [x.status, x.expenseIds.join(',') || null, x.how ?? null]]))
const dec = (o) => ({ id: o.id ?? `d${++n}`, movement_id: o.m ?? null, paperless_expense_id: o.e ?? null, decision: o.k, reason: o.r ?? null, created_at: o.at ?? '2026-12-12T10:00:00Z', revoked_at: o.rev ?? null })

// exact + ±₪1
check('exact amount + date + name → documented', st(run([mv({ id: 'a', d: '2026-11-10', a: 12345, desc: 'TEST SHOP' })], [ex({ id: 'x', d: '2026-11-10', a: 12345 })])), { a: ['documented', 'x', 'amount_date_name'] })
check('±₪1 still matches (₪0.99 off)', st(run([mv({ id: 'a', d: '2026-11-10', a: 12345, desc: 'TEST SHOP' })], [ex({ id: 'x', d: '2026-11-10', a: 12444 })])).a[0], 'documented')
check('₪1.01 off → not documented (suggested by name)', st(run([mv({ id: 'a', d: '2026-11-10', a: 12345, desc: 'TEST SHOP' })], [ex({ id: 'x', d: '2026-11-10', a: 12446 })])).a[0], 'suggested')
// FX 3%
check('FX charge within 3% → documented', st(run([mv({ id: 'a', d: '2026-11-10', a: 10000, desc: 'CALENDARBRIDGE', fx: 'USD' })], [ex({ id: 'x', d: '2026-11-11', a: 10290, s: 'calendarbridge' })])).a[0], 'documented')
check('FX charge 3.5% off → not documented', st(run([mv({ id: 'a', d: '2026-11-10', a: 10000, desc: 'CALENDARBRIDGE', fx: 'USD' })], [ex({ id: 'x', d: '2026-11-11', a: 10350, s: 'calendarbridge' })])).a[0], 'suggested')
check('ILS charge 2% off is NOT an FX tolerance', st(run([mv({ id: 'a', d: '2026-11-10', a: 10000, desc: 'TEST SHOP' })], [ex({ id: 'x', d: '2026-11-10', a: 10200 })])).a[0], 'suggested')
// date window −20 / +10
check('document 20 days before → match', st(run([mv({ id: 'a', d: '2026-11-21', a: 5000 })], [ex({ id: 'x', d: '2026-11-01', a: 5000 })])).a[0], 'documented')
check('document 21 days before → missing', st(run([mv({ id: 'a', d: '2026-11-22', a: 5000 })], [ex({ id: 'x', d: '2026-11-01', a: 5000 })])).a[0], 'missing')
check('document 10 days after → match', st(run([mv({ id: 'a', d: '2026-11-01', a: 5000 })], [ex({ id: 'x', d: '2026-11-11', a: 5000 })])).a[0], 'documented')
check('document 11 days after → missing', st(run([mv({ id: 'a', d: '2026-11-01', a: 5000 })], [ex({ id: 'x', d: '2026-11-12', a: 5000 })])).a[0], 'missing')
check('FX charge with no name signal is never matched on amount + date alone', st(run([mv({ id: 'a', d: '2026-10-31', a: 32301, desc: 'ANTHROPIC* CLAUDE SUB', fx: 'USD' })], [ex({ id: 'x', d: '2026-10-27', a: 31506, s: 'וורט.אי.איי בעמ' })])).a[0] !== 'documented', true)
check('shared short word "פז" is a name signal', M.nameSimilar('פז חברת נפט', 'פזומט מקבוצת פז בעמ'), true)
// unique amount + date without a name
check('no name signal, unique amount+date on both sides → documented (unique)', st(run([mv({ id: 'a', d: '2026-11-05', a: 7777, desc: 'XYZ' })], [ex({ id: 'x', d: '2026-11-06', a: 7777, s: 'אחר לגמרי' })])).a, ['documented', 'x', 'unique_amount_date'])
check('no name signal, two equal candidates → suggested only', run([mv({ id: 'a', d: '2026-11-05', a: 7777, desc: 'XYZ' })], [ex({ id: 'x', d: '2026-11-06', a: 7777, s: 'אחר' }), ex({ id: 'y', d: '2026-11-07', a: 7777, s: 'שונה' })]).movements[0].status, 'suggested')
check('no name signal + ₪0.57 off → suggested, not documented', run([mv({ id: 'a', d: '2026-10-17', a: 6443, desc: 'PERPLEXITY PRO' })], [ex({ id: 'x', d: '2026-09-29', a: 6500, s: 'הפיצוציה' })]).movements[0].status, 'suggested')
check('invoice request: bank wording for a bank payment', /שולם מחשבון הבנק/.test(M.invoiceRequestText({ description: 'x', txn_date: '2026-10-01', amount: 100, source: 'bank' })) && /חויב כרטיס האשראי/.test(M.invoiceRequestText({ description: 'x', txn_date: '2026-10-01', amount: 100, source: 'max' })), true)
// aliases
check('alias beats a closer name-less candidate', st(run([mv({ id: 'a', d: '2026-11-05', a: 7777, desc: 'PAYPAL *JONI', mn: 'paypal *joni' })], [ex({ id: 'x', d: '2026-11-05', a: 7777, s: 'אחר' }), ex({ id: 'y', d: '2026-11-09', a: 7777, s: 'ג׳וני פירוגס' })], [], [{ merchant_norm: 'paypal *joni', supplier_key: M.supplierKey({ supplier: 'ג׳וני פירוגס' }) }])).a, ['documented', 'y', 'alias'])
// installments N ↔ 1
{
  const ms = [mv({ id: 'i1', d: '2026-10-05', a: 4672, desc: 'ALLJOBS' }), mv({ id: 'i2', d: '2026-11-05', a: 4673, desc: 'ALLJOBS' }), mv({ id: 'i3', d: '2026-12-05', a: 4673, desc: 'ALLJOBS' })]
  const r = run(ms, [ex({ id: 'x', d: '2026-10-04', a: 9345, s: 'AllJobs' })])
  check('installments: 2 charges inside 60 days Σ = invoice → both documented, the 3rd missing', ['i1', 'i2', 'i3'].map((k) => st(r)[k][0]), ['documented', 'documented', 'missing'])
  check('installments: how = installments, the reverse list shows the document matched to both', [st(r).i1[2], r.expenses[0].status, r.expenses[0].movementIds], ['installments', 'matched', ['i1', 'i2']])
  const far = run([mv({ id: 'f1', d: '2026-08-01', a: 5000, desc: 'ALLJOBS' }), mv({ id: 'f2', d: '2026-10-05', a: 5000, desc: 'ALLJOBS' })], [ex({ id: 'x', d: '2026-08-01', a: 10000, s: 'AllJobs' })])
  // Repair 72: beyond 60 days they are never combined AUTOMATICALLY — they become an "התאמה מוצעת" (series up to 12 months)
  check('installments beyond 60 days are not documented automatically (Repair 72: suggested as a series)', far.movements.map((x) => [x.status, x.how]), [['suggested', 'series'], ['suggested', 'series']])
}
// Repair 72 — consolidated invoice: links, the supplier rule, exhaustion, the 12-month suggestion
{
  const SH = (id, d) => mv({ id, d, a: 324972, desc: 'שקנאי נט בע"מ דרושים', mn: 'שקנאי נט בע"מ דרושים', cat: 'לוחות דרושים ומערכות גיוס' })
  const doc = ex({ id: 'x9340', d: '2026-09-14', a: 1624860, s: 'שקנאי נט בעמ', no: '9340' })
  const five = [SH('s1', '2026-01-07'), SH('s2', '2026-02-17'), SH('s3', '2026-09-16'), SH('s4', '2026-10-18'), SH('s5', '2026-11-18')]
  const base = M.reconcileExpenses({ movements: five, expenses: [doc], decisions: [], aliases: [] })
  check('שקנאי today (no note): 5 × 3,249.72 over 10 months are only a SUGGESTION of 9340 (never automatic)', base.movements.map((x) => [x.status, x.how, x.expenseIds[0]]), five.map(() => ['suggested', 'series', 'x9340']))
  const links = five.map((m) => ({ movement_id: m.id, paperless_expense_id: 'x9340' }))
  const applied = M.reconcileExpenses({ movements: five, expenses: [doc], decisions: [], aliases: [], links })
  check('after "אשר והחל": all 5 documented, how covered_series, covered link', applied.movements.map((x) => [x.status, x.how, x.covered]), five.map(() => ['documented', 'covered_series', 'link']))
  check('after "אשר והחל": document 9340 matched to the 5 payments; month header counts them documented, VAT at risk 0', [applied.expenses[0].status, applied.expenses[0].movementIds.length, M.reconMonth(applied, '2026-11').documented, M.reconMonth(applied, '2026-11').vatAtRisk], ['matched', 5, 324972, 0])
  check('a revoked link is ignored', M.reconcileExpenses({ movements: five, expenses: [doc], decisions: [], aliases: [], links: links.map((l, i) => (i === 0 ? { ...l, revoked_at: '2026-12-12T10:00:00Z' } : l)) }).movements[0].status !== 'documented' || false, true)
  // rule: doc of 4 payments, 2 linked → the next 2 are covered automatically, the 5th is exhausted
  const doc4 = ex({ id: 'x4', d: '2026-06-01', a: 4 * 324972, s: 'שקנאי נט בעמ', no: '9400' })
  const p = [SH('r1', '2026-06-02'), SH('r2', '2026-07-02'), SH('r3', '2026-08-02'), SH('r4', '2026-09-02'), SH('r5', '2026-10-02')]
  const rule = { id: 'rule1', paperless_expense_id: 'x4', merchant_norms: ['שקנאי נט בע"מ דרושים'], payment_amount: 324972 }
  const rr = M.reconcileExpenses({ movements: p, expenses: [doc4], decisions: [], aliases: [], links: [{ movement_id: 'r1', paperless_expense_id: 'x4' }, { movement_id: 'r2', paperless_expense_id: 'x4' }], seriesRules: [rule] })
  check('rule: later payments of the same amount are covered while the balance lasts (r3, r4 → rule)', rr.movements.map((x) => [x.status, x.covered ?? null]), [['documented', 'link'], ['documented', 'link'], ['documented', 'rule'], ['documented', 'rule'], ['missing', null]])
  check('rule: the series is exhausted → the next payment is missing with "התשלומים עברו את סכום חשבונית 9400"', rr.movements[4].seriesNote, 'התשלומים עברו את סכום חשבונית 9400')
  const rr2 = M.reconcileExpenses({ movements: [...p, mv({ id: 'other', d: '2026-08-03', a: 500000, desc: 'שקנאי נט בע"מ דרושים', mn: 'שקנאי נט בע"מ דרושים' })], expenses: [doc4], decisions: [], aliases: [], links: [{ movement_id: 'r1', paperless_expense_id: 'x4' }], seriesRules: [rule] })
  check('rule: a payment of another amount is not taken by the rule', rr2.movements.find((x) => x.m.id === 'other').covered ?? null, null)
  check('rule: a revoked rule does nothing', M.reconcileExpenses({ movements: p, expenses: [doc4], decisions: [], aliases: [], links: [{ movement_id: 'r1', paperless_expense_id: 'x4' }], seriesRules: [{ ...rule, revoked_at: '2026-12-12T10:00:00Z' }] }).movements[2].covered ?? null, null)
  check('rule: a decided "פרטי" payment stays private (Oren wins)', M.reconcileExpenses({ movements: p, expenses: [doc4], decisions: [dec({ m: 'r3', k: 'private' })], aliases: [], links: [{ movement_id: 'r1', paperless_expense_id: 'x4' }], seriesRules: [rule] }).movements[2].status, 'private')
  // the 12-month window
  const far12 = M.reconcileExpenses({ movements: [SH('y1', '2025-08-01'), SH('y2', '2026-09-01')], expenses: [ex({ id: 'y', d: '2026-03-01', a: 649944, s: 'שקנאי נט בעמ', no: '1' })], decisions: [], aliases: [] })
  check('series spanning > 12 months is not suggested', far12.movements.map((x) => x.status), ['missing', 'missing'])
  check('no links / rules given → exactly the Repair 69 result (additive)', JSON.stringify(M.reconcileExpenses({ movements: five, expenses: [doc], decisions: [], aliases: [], links: [], seriesRules: [] })) === JSON.stringify(base), true)
}
// exclusions
{
  const r = run([mv({ id: 't', d: '2026-11-15', a: 900000, cat: 'מסים ורשויות' }), mv({ id: 's', d: '2026-11-09', a: 1500000, src: 'bank', cat: 'שכר' }), mv({ id: 'p', d: '2026-11-03', a: 2500, cat: 'פרטי בכרטיס העסקי' }),
    mv({ id: 'f', d: '2026-11-03', a: 300000, cat: 'חיסכון/קרן כספית' }), mv({ id: 'i', d: '2026-11-03', a: 1000, cat: 'ריבית ועמלות בנק' }), mv({ id: 'l', d: '2026-11-03', a: 17000, cat: 'הלוואות (החזר קרן)' }), mv({ id: 'pe', d: '2026-11-03', a: 181600, cat: 'פנסיה וקופות' })], [])
  // Repair 82 (deliberate change, Oren 19/12/2026 "אל תחליט לבד אף פעם"): a category from a rule Oren did not approve is only a PROPOSAL
  check('R82: unapproved judgement categories → proposals only (status stays missing)', r.movements.map((x) => [x.m.id, x.status, x.proposal?.status ?? null]), [['t', 'missing', 'not_required'], ['s', 'missing', 'not_required'], ['p', 'missing', 'private'], ['f', 'missing', 'not_required'], ['i', 'missing', 'not_required'], ['l', 'missing', 'not_required'], ['pe', 'missing', 'not_required']])
  const ex7 = r.movements.map((x) => x.m)
  const rules = [{ id: 'R1', pattern: 'TEST SHOP', match_field: 'description', source: null, from_date: null, category: 'מסים ורשויות', priority: 30 }]
  const ra = M.reconcileExpenses({ movements: [ex7[0]], expenses: [], decisions: [], aliases: [], categoryRules: rules, approvals: [{ kind: 'category_rule', rule_id: 'R1' }] })
  check('R82: an APPROVED category rule applies → not_required, auto rule, ruleKey', [ra.movements[0].status, ra.movements[0].auto, ra.movements[0].ruleKey, ra.movements[0].proposal ?? null], ['not_required', 'rule', 'category:R1', null])
  const rr = M.reconcileExpenses({ movements: [ex7[0]], expenses: [], decisions: [], aliases: [], categoryRules: rules, approvals: [{ kind: 'category_rule', rule_id: 'R1', revoked_at: '2026-12-19T10:00:00Z' }] })
  check('R82: a revoked approval → back to a proposal', [rr.movements[0].status, rr.movements[0].proposal?.ruleKey], ['missing', 'category:R1'])
  const rOther = M.reconcileExpenses({ movements: [{ ...ex7[0], category: 'פרטי בכרטיס העסקי' }], expenses: [], decisions: [], aliases: [], categoryRules: rules, approvals: [{ kind: 'category_rule', rule_id: 'R1' }] })
  check('R82: approval of a rule of ANOTHER category does not apply', [rOther.movements[0].status, rOther.movements[0].proposal?.status], ['missing', 'private'])
  const oren = [{ id: 'R2', pattern: 'test shop', match_field: 'merchant', source: null, from_date: null, category: 'פרטי בכרטיס העסקי', priority: 100 }]
  const ro = M.reconcileExpenses({ movements: [{ ...ex7[0], category: 'פרטי בכרטיס העסקי' }], expenses: [], decisions: [], aliases: [], categoryRules: oren, approvals: [] })
  check('R82: Oren\'s own merchant assignment (priority 100) is his decision → applies', [ro.movements[0].status, ro.movements[0].auto], ['private', 'rule'])
  const prov = [{ id: 'R3', pattern: 'אופנה', match_field: 'provider_category', source: null, from_date: null, category: 'פרטי בכרטיס העסקי', priority: 5 }]
  const zag = { ...ex7[0], id: 'zag', description: 'א זגורי אביזרי תאורה בע"מ', merchant_norm: 'א זגורי אביזרי תאורה בע"מ', provider_category: 'אופנה', category: 'פרטי בכרטיס העסקי', amount: 14000 }
  const rz = M.reconcileExpenses({ movements: [zag], expenses: [], decisions: [], aliases: [], categoryRules: prov, approvals: [] })
  check('R82: the זגורי case — provider category "אופנה" seed rule → proposal "פרטי?", counted as missing', [rz.movements[0].status, rz.movements[0].proposal?.status, rz.movements[0].proposal?.ruleKey, M.reconMonth(rz, '2026-11').privateSum, M.reconMonth(rz, '2026-11').missing], ['missing', 'private', 'category:R3', 0, 14000])
  check('R82: ruleLabel names the rule', M.ruleLabel(prov[0]), 'קטגוריית הכרטיס "אופנה" → פרטי בכרטיס העסקי')
  const rp = M.reconcileExpenses({ movements: [zag], expenses: [], decisions: [dec({ m: 'zag', k: 'proposal_rejected' })], aliases: [], categoryRules: prov, approvals: [] })
  check('R82: "לא" on a proposal removes it (status unchanged)', [rp.movements[0].status, rp.movements[0].proposal ?? null], ['missing', null])
  const rk = M.reconcileExpenses({ movements: [zag], expenses: [], decisions: [dec({ m: 'zag', k: 'private' })], aliases: [], categoryRules: prov, approvals: [] })
  check('R82: "אשר" = Oren\'s private decision → private', [rk.movements[0].status, rk.movements[0].why], ['private', 'סומן כפרטי'])
  const rd = M.reconcileExpenses({ movements: [zag], expenses: [ex({ id: 'zx', d: '2026-11-13', a: 14000, s: 'א. זגורי אביזרי תאורה בעמ' })], decisions: [], aliases: [], categoryRules: prov, approvals: [] })
  check('R82: a proposal row that matches its document → documented, proposal dropped', [rd.movements[0].status, rd.movements[0].proposal ?? null], ['documented', null])
  // a proposal row is never paired on amount + date alone (a ₪10 bank fee ↔ an unrelated ₪10 locksmith receipt, seen on real data 19/12/2026)
  const feeRule = [{ id: 'RF', pattern: 'עמלת', match_field: 'description', source: null, from_date: null, category: 'ריבית ועמלות בנק', priority: 10 }]
  const fee = { ...ex7[0], id: 'fee', source: 'bank', account_ref: 'b', description: 'עמלת פעולה', merchant_norm: 'עמלת פעולה', category: 'ריבית ועמלות בנק', amount: 1000, provider_category: null }
  const rf = M.reconcileExpenses({ movements: [fee], expenses: [ex({ id: 'lock', d: fee.txn_date, a: 1000, s: 'בטחון המפתח והמנעול' })], decisions: [], aliases: [], categoryRules: feeRule, approvals: [] })
  check('R82: a proposal row is not paired on amount + date alone (stays missing + proposal; the receipt stays without payment)', [rf.movements[0].status, rf.movements[0].proposal?.status, rf.expenses[0].status], ['missing', 'not_required', 'no_payment'])
  const rf2 = M.reconcileExpenses({ movements: [fee], expenses: [ex({ id: 'lock', d: fee.txn_date, a: 1000, s: 'בטחון המפתח והמנעול' })], decisions: [dec({ m: 'fee', k: 'proposal_rejected' })], aliases: [], categoryRules: feeRule, approvals: [] })
  check('R82: … after "לא" the row is an ordinary business charge (matched as usual)', rf2.movements[0].status, 'documented')
  // owner + payroll: approved by Oren 12/12 → automatic; revoked → proposals
  const own = mv({ id: 'own', d: '2026-11-03', a: 500000, src: 'bank', desc: 'העברה באינטרנט', cat: 'לא משויך' })
  const pay = mv({ id: 'pay', d: '2026-11-09', a: 900000, src: 'bank', desc: 'תשלום משכורות', cat: 'לא משויך' })
  const ap = (k, rev) => ({ kind: k, rule_id: null, revoked_at: rev ?? null })
  const r1 = M.reconcileExpenses({ movements: [own, pay], expenses: [], decisions: [], aliases: [], ownerTransferIds: new Set(['own']), approvals: [ap('owner_transfer'), ap('payroll')] })
  check('R82: owner withdrawal + payroll approved → not_required automatically', r1.movements.map((x) => [x.status, x.auto, x.ruleKey]), [['not_required', 'owner', 'owner_transfer'], ['not_required', 'payroll', 'payroll']])
  const r2 = M.reconcileExpenses({ movements: [own, pay], expenses: [], decisions: [], aliases: [], ownerTransferIds: new Set(['own']), approvals: [ap('owner_transfer', '2026-12-19T10:00:00Z'), ap('payroll', '2026-12-19T10:00:00Z')] })
  check('R82: "בטל כלל" on both → proposals, status missing', r2.movements.map((x) => [x.status, x.proposal?.ruleKey]), [['missing', 'owner_transfer'], ['missing', 'payroll']])
  const r3 = M.reconcileExpenses({ movements: [own, pay], expenses: [], decisions: [], aliases: [], ownerTransferIds: new Set(['own']) })
  check('R82: no approvals list given → the two 12/12 rules stay approved (back-compat)', r3.movements.map((x) => x.status), ['not_required', 'not_required'])
  check('never candidates: card_settlement / income / transfer / balance_row / a refund', run([mv({ d: '2026-11-01', a: 100, kind: 'card_settlement' }), mv({ d: '2026-11-01', a: -100, kind: 'income' }), mv({ d: '2026-11-01', a: 100, kind: 'transfer' }), mv({ d: '2026-11-01', a: 100, kind: 'balance_row' }), mv({ d: '2026-11-01', a: -500 })], []).movements.length, 0)
}
// reverse list
{
  const r = run([mv({ id: 'a', d: '2026-11-10', a: 5000 })], [ex({ id: 'x', d: '2026-11-10', a: 5000 }), ex({ id: 'y', d: '2026-11-12', a: 99900, s: 'ספק בלי תשלום' }), ex({ id: 'z', d: '2026-11-13', a: 1000, s: 'שולם פרטי' }), ex({ id: 'w', d: '2026-11-14', a: 2000, s: 'נמחק', removed: '2026-12-01' })],
    [dec({ e: 'z', k: 'paid_private' })])
  check('reverse list: matched / no_payment / paid_private / removed', r.expenses.map((x) => [x.e.id, x.status]), [['x', 'matched'], ['y', 'no_payment'], ['z', 'paid_private'], ['w', 'removed']])
  const mo = M.reconMonth(r, '2026-11')
  check('reconMonth: noPayment lists y only; expenseResolved lists z', [mo.noPayment.map((x) => x.e.id), mo.expenseResolved.map((x) => x.e.id)], [['y'], ['z']])
}
// no double use of one document
{
  const r = run([mv({ id: 'a', d: '2026-11-10', a: 5000 }), mv({ id: 'b', d: '2026-11-11', a: 5000 })], [ex({ id: 'x', d: '2026-11-10', a: 5000 })])
  check('no double use: two equal charges, one document → one documented, the other NOT documented', r.movements.map((x) => x.status).sort(), ['documented', 'missing'])
  check('no double use: the document points to exactly one movement', r.expenses[0].movementIds.length, 1)
  const c = run([mv({ id: 'a', d: '2026-11-10', a: 5000 }), mv({ id: 'b', d: '2026-11-11', a: 5000 })], [ex({ id: 'x', d: '2026-11-10', a: 5000 })], [dec({ m: 'b', e: 'x', k: 'confirm_match' })])
  check('a confirmed match wins over the automatic one (b ↔ x), a stays missing', [st(c).a[0], st(c).b], ['missing', ['documented', 'x', 'confirmed']])
}
// decisions: reject, private, no_invoice, revoke, requested
{
  const base = [mv({ id: 'a', d: '2026-11-10', a: 5000 })], doc = [ex({ id: 'x', d: '2026-11-10', a: 5000 })]
  check('"לא זה" (reject) removes the pair → missing', st(run(base, doc, [dec({ m: 'a', e: 'x', k: 'reject_match' })])).a[0], 'missing')
  check('a revoked reject is ignored → documented again', st(run(base, doc, [dec({ m: 'a', e: 'x', k: 'reject_match', rev: '2026-12-12T11:00:00Z' })])).a[0], 'documented')
  check('"פרטי" moves it out', st(run(base, [], [dec({ m: 'a', k: 'private' })])).a[0], 'private')
  const ni = run(base, [], [dec({ m: 'a', k: 'no_invoice', r: 'תרומה' })])
  check('"לא דורש חשבונית" with its reason', [ni.movements[0].status, ni.movements[0].why], ['not_required', 'תרומה'])
  const rq = run(base, [], [dec({ m: 'a', k: 'invoice_requested' }), dec({ m: 'a', k: 'uploaded' })])
  check('requested / uploaded keep it missing with flags', [rq.movements[0].status, rq.movements[0].flags.map((f) => f.decision)], ['missing', ['invoice_requested', 'uploaded']])
}
// month numbers + VAT at risk + pending source
{
  const r = run([mv({ id: 'a', d: '2026-11-10', a: 11800 }), mv({ id: 'b', d: '2026-11-11', a: 23600, desc: 'NO DOC' }), mv({ id: 't', d: '2026-11-15', a: 50000, cat: 'מסים ורשויות' }), mv({ id: 'p', d: '2026-11-15', a: 700, cat: 'פרטי בכרטיס העסקי' })], [ex({ id: 'x', d: '2026-11-10', a: 11800 })])
  const mo = M.reconMonth(r, '2026-11')
  // Repair 82: the tax + private categories are proposals (unapproved) → counted as missing until Oren decides
  check('month (R82): business = documented + missing; pct; VAT at risk = 18/118 of missing', [mo.business, mo.documented, mo.missing, mo.pct, mo.vatAtRisk, mo.notRequired, mo.privateSum], [86100, 11800, 74300, 13, 11334, 0, 0])
  const rules = [{ id: 'T', pattern: 'מס הכנסה', match_field: 'description', source: null, from_date: null, category: 'מסים ורשויות', priority: 30 }, { id: 'P', pattern: 'אופנה', match_field: 'provider_category', source: null, from_date: null, category: 'פרטי בכרטיס העסקי', priority: 5 }]
  const movs2 = r.movements.map((x) => x.m.id === 't' ? { ...x.m, description: 'מס הכנסה' } : x.m.id === 'p' ? { ...x.m, description: 'חנות', provider_category: 'אופנה' } : x.m)
  const ra = M.reconcileExpenses({ movements: movs2, expenses: [ex({ id: 'x', d: '2026-11-10', a: 11800 })], decisions: [], aliases: [], categoryRules: rules, approvals: [{ kind: 'category_rule', rule_id: 'T' }, { kind: 'category_rule', rule_id: 'P' }] })
  const moA = M.reconMonth(ra, '2026-11')
  check('month (R82, rules approved): the Repair 69 numbers', [moA.business, moA.documented, moA.missing, moA.pct, moA.vatAtRisk, moA.notRequired, moA.privateSum], [35400, 11800, 23600, 33, 3600, 50000, 700])
  const p = run([mv({ id: 'a', d: '2026-12-03', a: 11800 })], [], [], [], new Set(['2026-11']))
  const pm = M.reconMonth(p, '2026-12')
  check('a month no sync covers → pending_source, not in missing, VAT at risk 0', [pm.rows.pending_source.length, pm.missing, pm.vatAtRisk, pm.awaitingSource], [1, 0, 0, true])
  check('empty month → zeros', (({ business, documented, missing, pct, vatAtRisk }) => [business, documented, missing, pct, vatAtRisk])(M.reconMonth(run([], []), '2026-05')), [0, 0, 0, 0, 0])
}
// names
check('normName drops בע"מ / Ltd / punctuation', [M.normName('וואנגוס בע"מ'), M.normName('Anthropic, PBC'), M.normName('PAYPAL *JONI PYROGS')], ['וואנגוס', 'anthropic', 'joni pyrogs'])
check('nameSimilar: card "וואנגוס בע"מ" ~ "וואנגוס בעמ"; "CLAUDE.AI SUBSCRIPTION" !~ "anthropic"', [M.nameSimilar('וואנגוס בע"מ', 'וואנגוס בעמ'), M.nameSimilar('CLAUDE.AI SUBSCRIPTION', 'anthropic , pbc')], [true, false])
check('invoiceRequestText carries date, amount and merchant', /12\/11\/2026/.test(M.invoiceRequestText({ description: 'ZOOM.US', txn_date: '2026-11-12', amount: 5240 })) && /ZOOM\.US/.test(M.invoiceRequestText({ description: 'ZOOM.US', txn_date: '2026-11-12', amount: 5240 })), true)
// Paperless mapping
{
  const row = M.mapExpenseDoc({ sDocumentID: 'abc', dt: '2026-10-02T00:00:00', sDocNumber: '5008', iAmount100: 194915, iVAT100: 35085, sSupplierID: 's1', sSupplierName: 'עומר הגדיש ', sTagName: 'הנח"ש וייעוץ' })
  check('mapExpenseDoc: total = before VAT + VAT, period, supplier trimmed', [row.amount_total, row.vat, row.amount_ex_vat, row.period, row.supplier, row.dedupe_key], ['2300.00', '350.85', '1949.15', '2026-10', 'עומר הגדיש', 'api|abc'])
  const fx = M.mapExpenseDoc({ sDocumentID: 'f', dt: '2026-10-26T00:00:00', iAmount100: 14774, sSupplierName: 'calenderbridge', sCurrency: 'USD', iAmountCurrency: 4800 })
  check('mapExpenseDoc: foreign document — ILS total, no VAT, currency kept', [fx.amount_total, fx.vat, fx.currency, fx.amount_currency], ['147.74', '0.00', 'USD', '48.00'])
  check('mapExpenseDoc: a client document is not an expense', M.mapExpenseDoc({ sDocumentID: 'b', dt: '2026-10-02T00:00:00', sClientID: 'c', sInvoiceType: 'Bill', iAmount100: 1 }), null)
  const plan = M.planExpenseSync([{ id: '1', paperless_doc_id: 'abc', doc_date: '2026-10-02', removed_at: null, source: 'api' }, { id: '2', paperless_doc_id: 'gone', doc_date: '2026-10-05', removed_at: null, source: 'api' }, { id: '3', paperless_doc_id: 'old', doc_date: '2025-05-05', removed_at: null, source: 'api' }], [row, fx], { from: '2026-01-01', to: '2026-12-12' })
  check('planExpenseSync: a document gone from Paperless inside the window → removed; outside the window untouched', [plan.remove, plan.inserted, plan.updated], [['2'], 1, 1])
}
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
