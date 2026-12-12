// Repair 72 — unit tests of src/lib/noteChecks.ts (synthetic data only; the Claude call is NOT made here — a MOCK answer is parsed).
//   npm run test:note-checks
import { M } from './r72/bundle.mjs'
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }
const ok = (name, cond, extra = '') => check(name + (extra ? ` (${extra})` : ''), !!cond, true)

const TODAY = '2026-12-12'
let n = 0
const mv = (o) => ({ id: o.id ?? `m${++n}`, source: o.src ?? 'max', account_ref: o.acc ?? '9071', txn_date: o.d, description: o.desc ?? 'שקנאי נט בע"מ דרושים', merchant_norm: o.mn ?? (o.desc ?? 'שקנאי נט בע"מ דרושים'), amount: o.a, kind: o.kind ?? 'spend', category: o.cat ?? 'לוחות דרושים ומערכות גיוס', original_currency: o.fx ?? null })
const ex = (o) => ({ id: o.id ?? `e${++n}`, doc_date: o.d, supplier: o.s ?? 'שקנאי נט בעמ', doc_number: o.no ?? '1', amount_total: o.a, account_name: o.acc ?? 'פרסום', removed_at: o.removed ?? null })
const base = (o) => ({ params: {}, noteText: '', scope: 'row', today: TODAY, aliases: [], ...o })

// ── the acceptance test: שקנאי נט — 5 × ₪3,249.72 = document 9340 (₪16,248.60) ──
const P = 324972
const sh = [
  mv({ id: 's1', d: '2026-01-07', a: P, src: 'cal', acc: '9073' }), mv({ id: 's2', d: '2026-02-17', a: P }), mv({ id: 's3', d: '2026-09-16', a: P }),
  mv({ id: 's4', d: '2026-10-18', a: P }), mv({ id: 's5', d: '2026-11-18', a: P }),
]
const doc9340 = ex({ id: 'x9340', d: '2026-09-14', a: 1624860, no: '9340' })
const others = [ex({ id: 'xo', d: '2026-10-01', a: 50000, s: 'סלקום' }), mv({ id: 'o1', d: '2026-10-02', a: 50000, desc: 'סלקום', mn: 'סלקום', cat: 'תקשורת' })]
const OREN = 'שקנאי נט — צריך לראות אם כבר הוזנה חשבונית מס על כל הסכום; עכשיו מה שאנחנו משלמים, אנחנו מקבלים קבלה ולא חשבונית מס נוספת.'
for (const rowId of ['s1', 's3', 's5']) {
  const r = M.checkNote(base({ intent: 'covered_by_one_invoice', noteText: OREN, scope: 'supplier', row: sh.find((m) => m.id === rowId), movements: [...sh, others[1]], expenses: [doc9340, others[0]], params: { supplier: 'שקנאי נט', whole_amount: true } }))
  check(`שקנאי (${rowId}): confirmed, document 9340, 5 payments, paid ₪16,248.60, remaining ₪0`, [r.verdict, r.cover.docNumber, r.cover.payments.length, r.cover.paid, r.cover.remaining, r.cover.over], ['confirmed', '9340', 5, 1624860, 0, false])
  check(`שקנאי (${rowId}): apply = cover all 5 → 9340, payment amount + merchant rule`, [r.apply.kind, r.apply.expenseId, r.apply.movementIds, r.apply.paymentAmount, r.apply.merchantNorms], ['cover', 'x9340', ['s1', 's2', 's3', 's4', 's5'], P, ['שקנאי נט בע"מ דרושים']])
}
{
  const r = M.checkNote(base({ intent: 'covered_by_one_invoice', noteText: OREN, scope: 'supplier', row: sh[4], movements: sh, expenses: [doc9340], params: { whole_amount: true } }))
  check('שקנאי: the Hebrew answer', r.answer, 'נמצאה חשבונית מס 9340 משקנאי נט מ-14/09/2026 על ₪16,248.60 (כולל מע"מ). שולמו 5 תשלומים של ₪3,249.72 (07/01, 17/02, 16/09, 18/10, 18/11) — סה"כ ₪16,248.60. נותר ₪0. ✅ ההערה שלך נכונה.')
  ok('שקנאי: says what was searched (Paperless + bank + cards, period)', /פייפרלס/.test(r.searched) && /הכרטיסים/.test(r.searched) && /06\/2025 עד 12\/12\/2026/.test(r.searched), r.searched)
  ok('שקנאי: payments outside −6/+12 months → says the search was widened', r.cover.widened && r.lines.some((l) => /הורחב/.test(l)))
  // without "על כל הסכום" in the note and without whole_amount the equal series over the look-back still finds it
  const r2 = M.checkNote(base({ intent: 'covered_by_one_invoice', noteText: 'יש חשבונית אחת על כל התשלומים', row: sh[2], movements: sh, expenses: [doc9340] }))
  check('שקנאי: found also without the whole-amount flag (equal series)', [r2.verdict, r2.cover.payments.length, r2.cover.remaining], ['confirmed', 5, 0])
}
// ── a series still being paid (remaining > 0) ──
{
  const doc = ex({ id: 'xp', d: '2026-09-01', a: 5 * 100000, s: 'אולג׳ובס', no: '77' })
  const pays = ['2026-09-02', '2026-10-02', '2026-11-02'].map((d, i) => mv({ id: `p${i}`, d, a: 100000, desc: 'ALLJOBS אולג׳ובס', mn: 'alljobs' }))
  const r = M.checkNote(base({ intent: 'covered_by_one_invoice', row: pays[2], movements: pays, expenses: [doc] }))
  check('partial series: 3 of 5 paid → confirmed, remaining ₪2,000', [r.verdict, r.cover.payments.length, r.cover.remaining, /נותר ₪2,000/.test(r.answer)], ['confirmed', 3, 200000, true])
}
// ── payments exceed the document ──
{
  const doc = ex({ id: 'xo2', d: '2026-03-01', a: 3 * 100000, s: 'ספק בדיקה', no: '55' })
  const pays = ['2026-03-02', '2026-04-02', '2026-05-02', '2026-06-02'].map((d, i) => mv({ id: `q${i}`, d, a: 100000, desc: 'ספק בדיקה', mn: 'ספק בדיקה' }))
  const r = M.checkNote(base({ intent: 'covered_by_one_invoice', row: pays[0], movements: pays, expenses: [doc] }))
  check('payments > document: the first 3 covered, the 4th over → warning "ייתכן שחסרה חשבונית נוספת"', [r.verdict, r.cover.payments.map((p) => p.id), r.cover.over, /שולם יותר מהחשבונית/.test(r.answer), /חסרה חשבונית נוספת/.test(r.answer)], ['confirmed', ['q0', 'q1', 'q2'], true, true, true])
  const r4 = M.checkNote(base({ intent: 'covered_by_one_invoice', row: pays[3], movements: pays, expenses: [doc] }))
  check('payments > document: the 4th payment itself is NOT covered → refuted, no apply', [r4.verdict, r4.apply], ['refuted', null])
}
// ── no document → refuted with what was found ──
{
  const r = M.checkNote(base({ intent: 'covered_by_one_invoice', noteText: OREN, row: sh[4], movements: sh, expenses: [ex({ id: 'small', d: '2026-11-18', a: 324972, no: '9999' })] }))
  check('no document above the payment → refuted, no apply', [r.verdict, r.apply], ['refuted', null])
  ok('refuted answer: "❌ לא מצאתי חשבונית מס משקנאי נט מעל ₪3,249.72 ב-18 החודשים האחרונים"', r.answer.startsWith('❌ לא מצאתי חשבונית מס משקנאי נט מעל ₪3,249.72 ב-18 החודשים האחרונים'), r.answer)
  ok('refuted lists what was found (the ₪3,249.72 document + the payments)', r.lines.some((l) => /9999/.test(l)) && r.lines.some((l) => /תשלומים לספק: 5/.test(l)))
  const old = M.checkNote(base({ intent: 'covered_by_one_invoice', row: sh[4], movements: sh, expenses: [ex({ id: 'old', d: '2024-01-01', a: 1624860, no: '1' })] }))
  check('a document older than 18 months is not used', old.verdict, 'refuted')
  const removed = M.checkNote(base({ intent: 'covered_by_one_invoice', row: sh[4], movements: sh, expenses: [{ ...doc9340, removed_at: '2026-12-01T00:00:00Z' }] }))
  check('a document removed in Paperless is not used', removed.verdict, 'refuted')
}
// ── payments already matched to another document are not reused ──
{
  const taken = new Map([['xother', ['s2']]])
  const r = M.checkNote(base({ intent: 'covered_by_one_invoice', row: sh[4], movements: sh, expenses: [doc9340], takenExpense: taken }))
  ok('a payment documented by another document is not counted in the series', r.verdict === 'refuted' || !r.cover.payments.some((p) => p.id === 's2'))
}
// ── invoice_in_paperless_other_name ──
{
  const row = mv({ id: 'r1', d: '2026-10-10', a: 321100, desc: 'העברה', mn: 'העברה', src: 'bank', acc: 'mizrahi-business', cat: null })
  const docs = [ex({ id: 'k1', d: '2026-10-01', a: 321100, s: 'קרסו נדל"ן', no: '5' }), ex({ id: 'k2', d: '2026-12-01', a: 321100, s: 'קרסו נדל"ן', no: '6' }), ex({ id: 'k3', d: '2026-10-12', a: 321150, s: 'משהו', no: '7' })]
  const r = M.checkNote(base({ intent: 'invoice_in_paperless_other_name', row, movements: [row], expenses: docs, params: { other_name: 'קרסו' } }))
  check('other name: amount ±₪1 + ±45 days regardless of supplier → 2 candidates (the 3rd is 52 days away)', [r.verdict, r.apply.candidates.map((c) => c.expenseId)], ['confirmed', ['k1', 'k3']])
  const t = M.checkNote(base({ intent: 'invoice_in_paperless_other_name', row, movements: [row], expenses: docs.slice(0, 1), takenExpense: new Map([['k1', ['zz']]]) }))
  check('other name: a candidate already matched elsewhere → refuted', [t.verdict, t.apply], ['refuted', null])
}
// ── invoice_in_mail ──
{
  const row = mv({ id: 'm1', d: '2026-11-03', a: 9900, desc: 'HOT', mn: 'hot', cat: 'תקשורת' })
  const f = M.checkNote(base({ intent: 'invoice_in_mail', row, movements: [row], expenses: [], mail: { status: 'found', subject: 'חשבונית HOT', sender: 'billing@hot.net.il', received_at: '2026-11-04T08:00:00Z', attachment_names: ['inv.pdf'] } }))
  check('mail found → confirmed, points to the mail panel', [f.verdict, /חשבוניות במייל/.test(f.answer), f.apply], ['confirmed', true, null])
  const nf = M.checkNote(base({ intent: 'invoice_in_mail', row, movements: [row], expenses: [], mail: { status: 'not_found' } }))
  check('mail not found → refuted', nf.verdict, 'refuted')
  const un = M.checkNote(base({ intent: 'invoice_in_mail', row, movements: [row], expenses: [], mail: { status: 'unavailable', error: 'החיבור למיקרוסופט פג' } }))
  check('mailbox unavailable → unclear (never a guess)', un.verdict, 'unclear')
}
// ── private / no_invoice_needed ──
{
  const row = mv({ id: 'pv', d: '2026-11-05', a: 15000, desc: 'מסעדה', mn: 'מסעדה', cat: 'כיבוד' })
  const sib = [mv({ id: 'pv2', d: '2026-10-05', a: 12000, desc: 'מסעדה', mn: 'מסעדה' }), mv({ id: 'pv3', d: '2026-09-05', a: 8000, desc: 'מסעדה', mn: 'מסעדה' })]
  const r = M.checkNote(base({ intent: 'private', row, movements: [row, ...sib], expenses: [] }))
  check('private, row scope → confirmed, decision private on the row only', [r.verdict, r.apply.kind, r.apply.decision, r.apply.movementIds], ['confirmed', 'decision', 'private', ['pv']])
  const statusOf = new Map([['pv', 'missing'], ['pv2', 'missing'], ['pv3', 'documented']])
  const s = M.checkNote(base({ intent: 'private', scope: 'supplier', row, movements: [row, ...sib], expenses: [], statusOf }))
  check('private, supplier scope → only the OPEN charges of the merchant', s.apply.movementIds, ['pv', 'pv2'])
  const c = M.checkNote(base({ intent: 'private', row, movements: [row], expenses: [ex({ id: 'pdoc', d: '2026-11-06', a: 15000, s: 'מסעדה' })] }))
  check('private but a Paperless document has the amount → unclear (warning)', c.verdict, 'unclear')
  const fx = mv({ id: 'fx', d: '2026-11-05', a: 7000, desc: 'NOTION', mn: 'notion', fx: 'USD' })
  const ni = M.checkNote(base({ intent: 'no_invoice_needed', row: fx, movements: [fx], expenses: [], params: { reason: 'שירות זר בלי חשבונית ישראלית' } }))
  check('no invoice needed → confirmed, decision no_invoice with the reason; FX line', [ni.verdict, ni.apply.decision, ni.apply.reason, ni.lines.some((l) => /מט״ח/.test(l))], ['confirmed', 'no_invoice', 'שירות זר בלי חשבונית ישראלית', true])
}
// ── refund / other party ──
{
  const row = mv({ id: 'rf', d: '2026-10-01', a: 50000, desc: 'KSP', mn: 'ksp', cat: 'ציוד' })
  const back = mv({ id: 'rb', d: '2026-10-20', a: -50000, desc: 'KSP', mn: 'ksp', kind: 'spend' })
  const r = M.checkNote(base({ intent: 'refund_or_reversal', row, movements: [row, back], expenses: [] }))
  check('refund found (same merchant, −₪500 within 90 days) → confirmed, no_invoice "בוטל / זוכה"', [r.verdict, r.apply.reason], ['confirmed', 'בוטל / זוכה'])
  const r2 = M.checkNote(base({ intent: 'refund_or_reversal', row, movements: [row], expenses: [] }))
  check('no refund → refuted, nothing to apply', [r2.verdict, r2.apply], ['refuted', null])
  const inc = mv({ id: 'in', d: '2026-10-15', a: -50000, desc: 'העברה מיוסי', mn: 'העברה מיוסי', kind: 'income', src: 'bank', acc: 'mizrahi-business' })
  const p = M.checkNote(base({ intent: 'paid_by_other_party', row, movements: [row, inc], expenses: [] }))
  check('paid by another party: an incoming ₪500 within 60 days → confirmed', p.verdict, 'confirmed')
}
// ── unknown ──
{
  const r = M.checkNote(base({ intent: 'unknown', row: sh[0], movements: sh, expenses: [] }))
  check('unknown → "לא הבנתי מה לבדוק — נסה לנסח" with 2 examples, no apply', [r.verdict, r.answer.startsWith('לא הבנתי מה לבדוק — נסה לנסח:'), r.lines.length, r.apply], ['unknown', true, 2, null])
}
// ── the interpretation (MOCK model answers) ──
check('parse: a valid answer', M.parseInterpretation({ intent: 'covered_by_one_invoice', supplier: 'שקנאי נט', amount: '16,248.60', doc_number: 'מס 9340', period_from: null, period_to: null, whole_amount: true, mail_hint: null, reason: null, other_name: null }),
  { intent: 'covered_by_one_invoice', params: { supplier: 'שקנאי נט', amount: 1624860, doc_number: '9340', period_from: null, period_to: null, whole_amount: true, mail_hint: null, reason: null, other_name: null } })
check('parse: an intent off the closed list → unknown (never guessed)', M.parseInterpretation({ intent: 'mark_as_paid' }).intent, 'unknown')
check('parse: garbage → unknown', M.parseInterpretation('not json').intent, 'unknown')
check('parse: bad dates / amounts → null', [M.parseInterpretation({ intent: 'private', amount: 'abc', period_from: '14/09/2026' }).params.amount, M.parseInterpretation({ intent: 'private', period_from: '14/09/2026' }).params.period_from], [null, null])
check('shekelsToAgorot without floating point', [M.shekelsToAgorot('3249.72'), M.shekelsToAgorot('₪ 16,248.6'), M.shekelsToAgorot('0'), M.shekelsToAgorot('1.234')], [324972, 1624860, null, null])
{
  const u = M.interpretUserText(OREN, sh[0], 'supplier')
  ok('the request carries the note + row facts, the card only as its last 4 digits', u.includes('שקנאי') && u.includes('3249.72 ILS') && u.includes('ending 9073') && u.includes('all charges of this supplier'))
  check('the schema: closed enum = 8 intents, strict object', [M.INTERPRET_SCHEMA.properties.intent.enum.length, M.INTERPRET_SCHEMA.additionalProperties, M.INTERPRET_SCHEMA.required.length], [8, false, 10])
}
check('formatting: shekel()', [M.shekel(1624860), M.shekel(0), M.shekel(324972), M.shekel(200000)], ['₪16,248.60', '₪0', '₪3,249.72', '₪2,000'])
check('formatting: displaySupplier / fromName', [M.displaySupplier('שקנאי נט בעמ'), M.displaySupplier('Anthropic PBC Ltd'), M.fromName('שקנאי נט'), M.fromName('Anthropic')], ['שקנאי נט', 'Anthropic PBC', 'משקנאי נט', 'מ-Anthropic'])

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
