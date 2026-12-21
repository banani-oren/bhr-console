// Repair 81 — unit tests of src/lib/entryChecks.ts (the 7 checks, the store plan, the digest) and src/lib/hoursAmount.ts.
//   npm run test:entry-checks      (synthetic data only)
import { M } from './r81/bundle.mjs'
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }
const ok = (name, cond) => check(name, !!cond, true)

const TODAY = '2026-12-19'
let n = 0
const mv = (o) => ({ id: o.id ?? `m${++n}`, source: o.src ?? 'bank', account_ref: 'x', txn_date: o.d, charge_date: o.d, description: o.desc ?? 'פירעון שיק (י)', merchant_norm: o.mn ?? (o.desc ?? 'פירעון שיק'), amount: o.a, kind: 'spend', category: o.cat ?? null, original_currency: o.fx ?? null })
const ex = (o) => ({ id: o.id ?? `e${++n}`, doc_date: o.d, supplier: o.s ?? 'קרסו נדל"ן בעמ', supplier_ref: o.ref ?? null, doc_number: o.no ?? String(++n), account_name: o.acc ?? 'שכירות', amount_total: o.a, vat: o.vat ?? Math.round(o.a * 1800 / 11800), currency: o.cur ?? null, removed_at: null, doc_type: o.type ?? null })
const run = ({ movements = [], expenses = [], decisions = [], aliases = [], links = [], seriesRules = [], today = TODAY }) => {
  const recon = M.reconcileExpenses({ movements, expenses, decisions, aliases, links, seriesRules })
  return M.runEntryChecks({ expenses, recon, decisions, aliases, links, seriesRules, today })
}
const codes = (f, id) => f.filter((x) => x.expense_id === id).map((x) => `${x.code}:${x.severity}`).sort()

// ── 1) סכום מול תשלום: the rent case — document ₪3,217 vs cheque ₪3,211 ──
{
  const e = ex({ id: 'rent', d: '2026-11-02', a: 321700, no: '26018' })
  const m = mv({ id: 'chq', d: '2026-11-10', a: 321100 })
  const f = run({ movements: [m], expenses: [e] })
  check('rent ₪3,217 vs cheque ₪3,211 → amount_payment warning', codes(f, 'rent'), ['amount_payment:warning'])
  const x = f.find((y) => y.code === 'amount_payment')
  ok('… message carries both numbers', x.message.includes('3,217.00') && x.message.includes('3,211.00') && x.message.includes('6.00'))
  check('… evidence: payment + diff', [x.evidence.payments[0].id, x.evidence.diff], ['chq', 600])
  ok('… suggested fix starts with "תקן בפייפרלס"', x.fix.startsWith('תקן בפייפרלס'))
}
{
  const e = ex({ id: 'r2', d: '2026-11-02', a: 321100 })
  const f = run({ movements: [mv({ d: '2026-11-03', a: 321100, desc: 'קרסו נדלן' })], expenses: [e] })
  check('exact payment (matched) → no finding', codes(f, 'r2'), [])
}
{
  const e = ex({ id: 'r3', d: '2026-11-02', a: 321700 })
  const f = run({ movements: [mv({ d: '2026-12-30', a: 321100 })], expenses: [e] })
  check('cheque 58 days after → not a near payment → no_payment (> 45 days old)', codes(f, 'r3'), ['no_payment:warning'])
}
{
  const e = ex({ id: 's1', d: '2026-10-26', a: 2990, s: 'ויקטורי סופרמרקטים', acc: 'כיבודים' })
  const f = run({ movements: [mv({ d: '2026-11-28', a: 3840, desc: 'סופר יודה' })], expenses: [e], today: '2026-11-30' })
  check('named near payment outside the matcher window → nothing (doc 35 days old)', codes(f, 's1'), [])
}
{
  const e = ex({ id: 'big', d: '2026-10-01', a: 1490, s: 'סופר Super', acc: 'כיבודים' })
  const f = run({ movements: [mv({ d: '2026-10-02', a: 4800, desc: 'סופר יודה' })], expenses: [e], today: '2026-10-20' })
  check('Δ ₪33 on a ₪14.90 doc is not "near" (max ₪10 / 3%)', codes(f, 'big'), [])
}
{
  const a = ex({ id: 'a1', d: '2026-11-02', a: 321700 }), b = ex({ id: 'a2', d: '2026-11-03', a: 323200 })
  const f = run({ movements: [mv({ id: 'c1', d: '2026-11-10', a: 321100 })], expenses: [a, b] })
  check('one cheque is claimed by ONE document (closest)', [codes(f, 'a1'), codes(f, 'a2')], [['amount_payment:warning'], ['no_payment:warning']])
}
{
  const e = ex({ id: 'conf', d: '2026-10-01', a: 50000, s: 'עומר הגדיש', acc: 'הנח"ש וייעוץ' })
  const m = mv({ id: 'tr', d: '2026-10-05', a: 48000, desc: 'העברה באינטרנט' })
  const dec = [{ id: 'd1', movement_id: 'tr', paperless_expense_id: 'conf', decision: 'confirm_match', reason: null, created_at: '2026-10-06T00:00:00Z' }]
  const f = run({ movements: [m], expenses: [e], decisions: dec })
  const x = f.find((y) => y.code === 'amount_payment')
  check('confirmed match with Δ ₪20 → amount_payment', [codes(f, 'conf'), x?.evidence.diff], [['amount_payment:warning'], 2000])
}
{
  const e = ex({ id: 'np', d: '2026-11-10', a: 10000, s: 'חנות' , acc: 'משרדיות'})
  check('no payment, 39 days → nothing yet', codes(run({ expenses: [e] }), 'np'), [])
  check('no payment, 46 days → no_payment warning', codes(run({ expenses: [e], today: '2026-12-26' }), 'np'), ['no_payment:warning'])
  const dec = [{ id: 'd2', movement_id: null, paperless_expense_id: 'np', decision: 'cash', reason: null, created_at: '2026-12-01T00:00:00Z' }]
  check('… Oren marked it "מזומן" → nothing', codes(run({ expenses: [e], decisions: dec, today: '2026-12-26' }), 'np'), [])
}

// ── 2) מע"מ ──
const vatOnly = (e) => codes(run({ expenses: [e], movements: [mv({ d: e.doc_date, a: e.amount_total, desc: e.supplier })] }), e.id)
check('foreign (Latin + pbc) with VAT → error', vatOnly(ex({ id: 'v1', d: '2026-10-03', a: 20700, vat: 3158, s: 'anthropic , pbc', acc: 'משרדיות' })), ['vat:error'])
check('foreign, VAT 0 → ok', vatOnly(ex({ id: 'v2', d: '2026-10-03', a: 20700, vat: 0, s: 'anthropic , pbc', acc: 'משרדיות' })), [])
check('foreign currency (unnamed) with VAT → error', vatOnly(ex({ id: 'v3', d: '2026-10-03', a: 10000, vat: 1525, s: 'ספק לא ידוע', cur: 'USD', acc: 'משרדיות' })), ['vat:error'])
check('Hebrew name in USD with 18% (וויקס.קום בעמ) → ok (Israeli)', vatOnly(ex({ id: 'v4', d: '2026-01-30', a: 6190, vat: 944, s: 'וויקס.קום בעמ', cur: 'USD', acc: 'פרסום' })), [])
check('Latin name in ILS, exactly 18% (arya) → warning only', vatOnly(ex({ id: 'v5', d: '2026-08-18', a: 460200, vat: 70200, s: 'arya', acc: 'עבודות חוץ' })), ['vat:warning'])
check('"ספק חו"ל כללי" with VAT 0 → ok (foreign)', vatOnly(ex({ id: 'v6', d: '2026-02-09', a: 34073, vat: 0, s: 'ספק חו"ל כללי', acc: 'משרדיות' })), [])
check('Israeli, full 18/118 → ok', vatOnly(ex({ id: 'v7', d: '2026-11-02', a: 321700 })), [])
check('Israeli, VAT 0 on a tax invoice → warning', vatOnly(ex({ id: 'v8', d: '2026-04-17', a: 17960, vat: 0, s: 'יוחננוף', acc: 'אחזקה העסק ותיקונים' })), ['vat:warning'])
check('Israeli car account 2/3 VAT → ok', vatOnly(ex({ id: 'v9', d: '2026-11-09', a: 2250, vat: 229, s: 'סנטרל פארק בעמ', acc: 'אחזקת רכב' })), [])
check('Israeli office account 2/3 VAT → warning', vatOnly(ex({ id: 'v10', d: '2026-11-09', a: 2250, vat: 229, s: 'סנטרל פארק בעמ', acc: 'משרדיות' })), ['vat:warning'])
check('municipal tax with VAT → warning', vatOnly(ex({ id: 'v11', d: '2026-06-16', a: 50467, vat: 7698, s: 'עירית תל אביב יפו', acc: 'מיסי עיריה' })), ['vat:warning'])
check('municipal tax VAT 0 → ok', vatOnly(ex({ id: 'v12', d: '2026-06-16', a: 50467, vat: 0, s: 'עירית תל אביב יפו', acc: 'מיסי עיריה' })), [])
check('gift VAT 0 → ok', vatOnly(ex({ id: 'v13', d: '2026-09-02', a: 40000, vat: 0, s: 'ביי מי', acc: 'שי לחג' })), [])
check('VAT off by ₪1 → ok (tolerance)', vatOnly(ex({ id: 'v14', d: '2026-11-02', a: 321700, vat: 49073 + 100 })), [])
check('supplierOrigin', ['anthropic , pbc', 'עומר הגדיש', 'ספק לא ידוע', 'Icloud'].map((s) => M.supplierOrigin({ supplier: s, currency: null })), ['foreign', 'il', 'unknown', 'foreign'])

// ── 3) סוג מסמך (only when a type is present) ──
check('receipt without a type → nothing (Paperless exposes none)', codes(run({ expenses: [ex({ id: 't0', d: '2026-11-01', a: 10000, acc: 'משרדיות' })], movements: [mv({ d: '2026-11-01', a: 10000, desc: 'קרסו' })] }), 't0'), [])
check('receipt (type) → doc_type warning', codes(run({ expenses: [ex({ id: 't1', d: '2026-11-01', a: 10000, acc: 'משרדיות', type: 'receipt' })], movements: [mv({ d: '2026-11-01', a: 10000, desc: 'קרסו' })] }), 't1'), ['doc_type:warning'])
{
  const inv = ex({ id: 't2inv', d: '2026-01-01', a: 100000, s: 'שקנאי נט', ref: 'sh', acc: 'פרסום' })
  const rc = ex({ id: 't2', d: '2026-11-01', a: 10000, s: 'שקנאי נט', ref: 'sh', acc: 'פרסום', type: 'receipt' })
  const f = run({ expenses: [inv, rc], movements: [mv({ d: '2026-11-01', a: 10000, desc: 'שקנאי נט' }), mv({ d: '2026-01-01', a: 100000, desc: 'שקנאי נט' })], seriesRules: [{ id: 'r', paperless_expense_id: 't2inv', merchant_norms: ['x'], payment_amount: 10000 }] })
  check('receipt of a "covered_by_one_invoice" supplier → exempt', codes(f, 't2'), [])
}

// ── 4) כפילות ──
{
  const a = ex({ id: 'd1', d: '2026-05-17', a: 1590, vat: 0, s: 'telegram messenger', no: '42561', acc: 'משרדיות' })
  const b = ex({ id: 'd2', d: '2026-05-18', a: 1590, vat: 0, s: 'telegram messenger', no: '942561', acc: 'משרדיות' })
  const f = run({ expenses: [a, b], movements: [mv({ d: '2026-05-17', a: 1590, desc: 'telegram' })] })
  // Repair 82 (deliberate change, Oren 19/12/2026 "כל ספרה משנה לחלוטין את העסקה"): 42561 ≠ 942561 → two documents
  check('R82: telegram 42561 / 942561 (same total, 1 day) → NOT a duplicate', f.filter((x) => x.code === 'duplicate').length, 0)
}
{
  // Repair 82: the real pairs Oren checked — each must NOT be flagged
  const pairs = [
    ['perplexity', '32941', '2026-04-05', '732941', '2026-04-06', 6990],
    ['ביי מי טכנולוגיות בעמ', '63606', '2026-09-02', '63612', '2026-09-02', 40000],
    ['ביי מי טכנולוגיות בעמ', '18474', '2026-03-30', '18519', '2026-03-30', 15000],
    ['telegram messenger', '42561', '2026-05-17', '942561', '2026-05-18', 1590],
  ]
  for (const [sup, n1, d1, n2, d2, amt] of pairs) {
    const f = run({ expenses: [ex({ id: 'p1', d: d1, a: amt, s: sup, no: n1, acc: 'משרדיות' }), ex({ id: 'p2', d: d2, a: amt, s: sup, no: n2, acc: 'משרדיות' })], today: '2026-12-19' })
    check(`R82: ${sup} ${n1} / ${n2} → not a duplicate`, f.filter((x) => x.code === 'duplicate').length, 0)
  }
  // a prefix / suffix / substring / one-digit change is never "the same number"
  for (const [n1, n2] of [['601', '6010'], ['601', '1601'], ['12345', '1234'], ['12345', '12346'], ['0601', '601']]) {
    const f = run({ expenses: [ex({ id: 'q1', d: '2026-05-01', a: 5000, s: 'ספק בדיקה', no: n1 }), ex({ id: 'q2', d: '2026-05-01', a: 5000, s: 'ספק בדיקה', no: n2 })], today: '2026-12-19' })
    check(`R82: ${n1} vs ${n2} → not the same number`, f.filter((x) => x.code === 'duplicate').length, 0)
  }
  check('R82: sameDocNumber is exact (spaces around only)', [M.sameDocNumber({ doc_number: ' 601 ' }, { doc_number: '601' }), M.sameDocNumber({ doc_number: '601' }, { doc_number: '6010' }), M.sameDocNumber({ doc_number: null }, { doc_number: null })], [true, false, false])
  // no number on both + exact same total + exact same date → still flagged; one day apart → not
  const nn = (id, d) => ({ ...ex({ id, d, a: 5000, s: 'ספק בדיקה' }), doc_number: null })
  const f1 = run({ expenses: [nn('z1', '2026-05-01'), nn('z2', '2026-05-01')], today: '2026-12-19' })
  check('R82: no numbers + same total + same date → error', codes(f1, 'z2').filter((c) => c.startsWith('dup')), ['duplicate:error'])
  const x = f1.find((y) => y.code === 'duplicate')
  check('… evidence has both documents', x.evidence.docs.map((d) => d.id), ['z1', 'z2'])
  check('R82: no numbers + same total, one day apart → not flagged', run({ expenses: [nn('z1', '2026-05-01'), nn('z2', '2026-05-02')], today: '2026-12-19' }).filter((y) => y.code === 'duplicate').length, 0)
  const half = [nn('h1', '2026-05-01'), ex({ id: 'h2', d: '2026-05-01', a: 5000, s: 'ספק בדיקה', no: '77' })]
  check('R82: only one of the two has a number → not flagged', run({ expenses: half, today: '2026-12-19' }).filter((y) => y.code === 'duplicate').length, 0)
}
{
  const a = ex({ id: 'n1', d: '2026-03-01', a: 5000, s: 'חניון', no: '601', acc: 'אחזקת רכב' })
  const b = ex({ id: 'n2', d: '2026-03-20', a: 5000, s: 'חניון', no: '601', acc: 'אחזקת רכב' })
  const c = ex({ id: 'n3', d: '2026-06-20', a: 9050, s: 'חניון', no: '601', acc: 'אחזקת רכב' })
  const f = run({ expenses: [a, b, c], today: '2026-07-01' })
  check('same supplier + same number + same total → error', codes(f, 'n2').filter((x) => x.startsWith('dup')), ['duplicate:error'])
  check('same number, other amount → warning', codes(f, 'n3').filter((x) => x.startsWith('dup')), ['duplicate:warning'])
}
{
  const a = ex({ id: 'k1', d: '2026-03-01', a: 5000, s: 'apple music', no: '1', vat: 0, acc: 'טלפון נייד' })
  const b = ex({ id: 'k2', d: '2026-04-01', a: 5000, s: 'apple music', no: '2', vat: 0, acc: 'טלפון נייד' })
  check('same total a month apart → no duplicate', run({ expenses: [a, b], today: '2026-04-02' }).filter((x) => x.code === 'duplicate').length, 0)
  const u1 = ex({ id: 'u1', d: '2026-03-01', a: 5000, s: 'ספק לא ידוע', no: '7' }), u2 = ex({ id: 'u2', d: '2026-03-02', a: 5000, s: 'ספק לא ידוע', no: '7' })
  check('unknown supplier is never a duplicate', run({ expenses: [u1, u2], today: '2026-03-03' }).filter((x) => x.code === 'duplicate').length, 0)
}

// ── 5) סעיף ──
{
  const docs = [1, 2, 3].map((i) => ex({ id: `h${i}`, d: `2026-0${i}-01`, a: 322000, s: 'עומר הגדיש', ref: 'om', acc: 'הנח"ש וייעוץ' }))
  docs.push(ex({ id: 'h4', d: '2026-04-01', a: 322000, s: 'עומר הגדיש', ref: 'om', acc: 'עבודות חוץ / קבלני משנה' }))
  const f = run({ expenses: docs, today: '2026-04-02' })
  const x = f.filter((y) => y.code === 'account_supplier')
  check('same supplier in two accounts → warning on the minority doc only', x.map((y) => y.expense_id), ['h4'])
  ok('… lists the accounts + counts and suggests the common one', x[0].message.includes('"הנח"ש וייעוץ" (3)') && x[0].fix.includes('"הנח"ש וייעוץ"'))
  check('… evidence.accounts', x[0].evidence.accounts, [{ account: 'הנח"ש וייעוץ', count: 3 }, { account: 'עבודות חוץ / קבלני משנה', count: 1 }])
}
{
  const e = ex({ id: 'c1', d: '2026-10-01', a: 15000, s: 'מסעדת הים', acc: 'פרסום' })
  const f = run({ expenses: [e], movements: [mv({ d: '2026-10-01', a: 15000, desc: 'מסעדת הים', cat: 'מסעדות וכיבוד' })] })
  check('restaurant payment booked under "פרסום" → account_category', codes(f, 'c1'), ['account_category:warning'])
  const g = run({ expenses: [{ ...e, account_name: 'כיבודים' }], movements: [mv({ d: '2026-10-01', a: 15000, desc: 'מסעדת הים', cat: 'מסעדות וכיבוד' })] })
  check('… under "כיבודים" → ok', codes(g, 'c1'), [])
  const h = run({ expenses: [e], movements: [mv({ d: '2026-10-01', a: 15000, desc: 'מסעדת הים', cat: 'לא משויך' })] })
  check('… unknown category never judged', codes(h, 'c1'), [])
}

// ── 6) תאריך ──
{
  const fut = ex({ id: 'f1', d: '2026-12-25', a: 10000, acc: 'משרדיות' })
  check('future document date → date warning', codes(run({ expenses: [fut] }), 'f1'), ['date:warning'])
  const e = ex({ id: 'f2', d: '2026-01-05', a: 10000, s: 'חנות', acc: 'משרדיות' })
  const m = mv({ id: 'p2', d: '2026-04-01', a: 10000, desc: 'העברה' })
  const dec = [{ id: 'd3', movement_id: 'p2', paperless_expense_id: 'f2', decision: 'confirm_match', reason: null, created_at: '2026-04-02T00:00:00Z' }]
  const f = run({ expenses: [e], movements: [m], decisions: dec })
  check('document 86 days before its payment → date warning', codes(f, 'f2'), ['date:warning'])
  const prev = ex({ id: 'f3', d: '2025-12-20', a: 10000, s: 'חנות', acc: 'משרדיות' })
  const m3 = mv({ id: 'p3', d: '2026-01-03', a: 10000, desc: 'העברה' })
  const f3 = M.runEntryChecks({ expenses: [prev], recon: M.reconcileExpenses({ movements: [m3], expenses: [prev], decisions: [{ id: 'd4', movement_id: 'p3', paperless_expense_id: 'f3', decision: 'confirm_match', reason: null, created_at: '2026-01-04T00:00:00Z' }], aliases: [] }), decisions: [], aliases: [], today: TODAY, from: '2025-01-01' })
  ok('previous tax year document for a 2026 payment → date warning', f3.some((x) => x.code === 'date' && x.message.includes('שנת המס 2025')))
}

// ── 7) פרטי מול עסקי ──
{
  const e = ex({ id: 'pv', d: '2026-11-13', a: 15300, s: 'א. זגורי אביזרי תאורה בעמ', acc: 'קניות סחורה' })
  const m = mv({ id: 'pm', src: 'max', d: '2026-11-13', a: 15300, desc: 'א זגורי אביזרי תאורה בע"מ' })
  const dec = [{ id: 'd5', movement_id: 'pm', paperless_expense_id: null, decision: 'private', reason: null, created_at: '2026-11-20T00:00:00Z' }]
  const f = run({ expenses: [e], movements: [m], decisions: dec })
  check('a document matching a charge Oren marked "פרטי" → error', codes(f, 'pv').filter((x) => x.startsWith('private')), ['private:error'])
  ok('… message "הוצאה פרטית הוזנה כעסקית"', f.find((x) => x.code === 'private').message.startsWith('הוצאה פרטית הוזנה כעסקית'))
  const g = run({ expenses: [e], movements: [m] })
  check('… not marked → no private finding', codes(g, 'pv').filter((x) => x.startsWith('private')), [])
  // Repair 82: a category the CONSOLE set ("פרטי בכרטיס העסקי" by a rule — even an approved one) is not Oren's mark → no finding
  const mc = { ...m, category: 'פרטי בכרטיס העסקי', provider_category: 'אופנה' }
  const rules = [{ id: 'R', pattern: 'אופנה', match_field: 'provider_category', source: null, from_date: null, category: 'פרטי בכרטיס העסקי', priority: 5 }]
  for (const approvals of [[], [{ kind: 'category_rule', rule_id: 'R' }]]) {
    const recon = M.reconcileExpenses({ movements: [mc], expenses: [e], decisions: [], aliases: [], categoryRules: rules, approvals })
    const h = M.runEntryChecks({ expenses: [e], recon, decisions: [], aliases: [], today: TODAY })
    check(`R82: category "פרטי" by a rule (${approvals.length ? 'approved' : 'unapproved'}) → no private finding`, codes(h, 'pv').filter((x) => x.startsWith('private')), [])
  }
}
// Repair 82: a bank fee waiting for Oren's answer ("הצעה: לא דורש חשבונית?") is not the payment of a small receipt (seen on real data 19/12/2026)
{
  const e = ex({ id: 'lock', d: '2026-09-10', a: 1000, s: 'בטחון המפתח והמנעול', no: '299', acc: 'אחזקה' })
  const fee = { ...mv({ id: 'fee', d: '2026-09-09', a: 400, desc: 'עמלת העברה ברשימה' }), category: 'ריבית ועמלות בנק' }
  const rules = [{ id: 'RF', pattern: 'עמלת', match_field: 'description', source: null, from_date: null, category: 'ריבית ועמלות בנק', priority: 10 }]
  const recon = M.reconcileExpenses({ movements: [fee], expenses: [e], decisions: [], aliases: [], categoryRules: rules, approvals: [] })
  const f = M.runEntryChecks({ expenses: [e], recon, decisions: [], aliases: [], today: TODAY })
  check('R82: an open fee proposal is not a candidate payment → no_payment (not amount_payment)', codes(f, 'lock'), ['no_payment:warning'])
}

// ── store plan ──
{
  const NOW = '2026-12-19T08:00:00Z'
  const f = (id, code) => ({ expense_id: id, code, severity: 'warning', message: 'm', fix: 'x', evidence: {} })
  const row = (id, e, code, status, extra = {}) => ({ id, paperless_expense_id: e, check_code: code, severity: 'warning', message: 'old', fix: null, evidence: {}, status, fix_reported_at: null, first_seen_at: '2026-12-01T00:00:00Z', closed_at: null, ...extra })
  const p = M.planEntryChecks([row('r1', 'e1', 'vat', 'open'), row('r2', 'e2', 'vat', 'open'), row('r3', 'e3', 'vat', 'dismissed'), row('r4', 'e4', 'vat', 'fixed'), row('r5', 'e5', 'vat', 'open', { fix_reported_at: '2026-12-18T00:00:00Z' })],
    [f('e1', 'vat'), f('e3', 'vat'), f('e4', 'vat'), f('e5', 'vat'), f('e6', 'vat'), f('e6', 'vat')], NOW)
  check('plan: new finding inserted once', p.insert.map((x) => x.paperless_expense_id), ['e6'])
  check('plan: passing open finding closed (fixed)', p.close, ['r2'])
  check('plan: dismissed stays dismissed (no status in patch)', p.update.find((u) => u.id === 'r3').patch.status, undefined)
  check('plan: a fixed finding failing again reopens', p.update.find((u) => u.id === 'r4').patch.status, 'open')
  check('plan: "תוקן בפייפרלס" but still failing → recheck_failed_at', p.update.find((u) => u.id === 'r5').patch.recheck_failed_at, NOW)
  check('plan: newCount = inserted + reopened', p.newCount, 2)
}
// ── digest ──
{
  const rows = [
    { status: 'open', first_seen_at: '2026-12-15T00:00:00Z', notified_at: null }, { status: 'open', first_seen_at: '2026-12-01T00:00:00Z', notified_at: null },
    { status: 'open', first_seen_at: '2026-12-16T00:00:00Z', notified_at: '2026-12-17T00:00:00Z' }, { status: 'dismissed', first_seen_at: '2026-12-16T00:00:00Z', notified_at: null },
  ]
  check('digest: open, last 7 days, not yet sent', M.digestItems(rows, '2026-12-20T07:30:00Z').length, 1)
  check('digestDue Sunday 09:29 Jerusalem → no', M.digestDue(new Date('2026-12-20T07:29:00Z'), null).due, false)
  check('digestDue Sunday 09:30 Jerusalem (winter UTC+2) → yes, week = 2026-12-20', M.digestDue(new Date('2026-12-20T07:30:00Z'), null), { due: true, week: '2026-12-20' })
  check('digestDue already sent this week → no', M.digestDue(new Date('2026-12-20T09:00:00Z'), '2026-12-20').due, false)
  check('digestDue Monday → no', M.digestDue(new Date('2026-12-21T08:00:00Z'), null).due, false)
  check('digestDue summer Sunday 09:30 IDT (06:30 UTC) → yes', M.digestDue(new Date('2027-06-06T06:30:00Z'), null).due, true)
  check('digestDue Sunday 17:05 → no (working hours)', M.digestDue(new Date('2026-12-20T15:05:00Z'), null).due, false)
  const mail = M.digestMail([{ severity: 'error', code: 'duplicate', doc_date: '2026-05-18', supplier: 'telegram <x>', doc_number: '942561', amount_total: 1590, message: 'ייתכן', fix: 'תקן' }], 'https://app.banani-hr.com/cashflow?tab=recon')
  check('digest subject', mail.subject, 'בדיקת הזנות — 1 חדשות (1 שגיאות)')
  ok('digest html: RTL, escaped, link', mail.html.includes('dir="rtl"') && mail.html.includes('telegram &lt;x&gt;') && mail.html.includes('https://app.banani-hr.com/cashflow?tab=recon'))
}

// ── hours amount helper (Part B) ──
{
  const H = M.H
  const clients = [{ id: 'shib', name: 'שיבומי אסטרטגיה', hourly_rate: 350 }, { id: 'cas', name: 'קסטרו', hourly_rate: '420.5' }, { id: 'nor', name: 'בלי תעריף', hourly_rate: null }]
  const rows = [{ client_id: 'shib', client_name: 'x', hours: 2.5 }, { client_id: 'cas', hours: 1.25 }, { client_id: 'shib', hours: '3' }, { client_id: 'nor', hours: 4 }, { client_id: null, client_name: 'זר', hours: 1 }]
  const g = H.hoursByClient(rows, clients)
  check('hoursByClient groups + order', g.map((x) => [x.key, x.name, x.hours]), [['shib', 'שיבומי אסטרטגיה', 5.5], ['cas', 'קסטרו', 1.25], ['nor', 'בלי תעריף', 4], ['n:זר', 'זר', 1]])
  check('amount = hours × rate in agorot (5.5 × 350 = ₪1,925; 1.25 × 420.5 = ₪525.63)', g.map((x) => x.amount), [192500, 52563, null, null])
  check('hoursAmountTotal', H.hoursAmountTotal(g), { amount: 245063, priced: 2, unpricedHours: 5 })
  check('no rows → 0', H.hoursAmountTotal(H.hoursByClient([], clients)), { amount: 0, priced: 0, unpricedHours: 0 })
  ok('formatIls he-IL', H.formatIls(192500).includes('1,925.00') && H.formatIls(192500).includes('₪'))
  check('same formula as finance.computeHoursInvoiceAmount (0.1 × 3 hours, rate 333.33)', H.hoursByClient([{ client_id: 'r', hours: 0.1 }, { client_id: 'r', hours: 0.2 }], [{ id: 'r', name: 'r', hourly_rate: 333.33 }])[0].amount, 10000)
}

// Repair 85: the automatic forwards of the week join the Sunday e-mail (additive)
{
  const L = [{ severity: 'warning', code: 'vat', doc_date: '2026-05-18', supplier: 'x', doc_number: '1', amount_total: 1000, message: 'm', fix: null }]
  const A = [{ date: '2026-12-01', supplier: 'ANTHROPIC', amount: 33547, subject: 'Your receipt', forwarded_at: '2026-12-02T08:00:00Z' }]
  check('digest without auto-forwards = unchanged subject', M.digestMail(L, 'https://x').subject, 'בדיקת הזנות — 1 חדשות')
  check('digest + auto-forwards: subject', M.digestMail(L, 'https://x', A).subject, 'בדיקת הזנות — 1 חדשות · 1 הועברו אוטומטית לפייפרלס')
  check('only auto-forwards: subject', M.digestMail([], 'https://x', A).subject, 'הועברו אוטומטית לפייפרלס — 1')
  check('only auto-forwards: the line is in the html', /ANTHROPIC/.test(M.digestMail([], 'https://x', A).html) && !/בדיקת ההוצאות שהוזנו/.test(M.digestMail([], 'https://x', A).html), true)
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
