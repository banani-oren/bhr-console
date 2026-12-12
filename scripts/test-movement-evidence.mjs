// Repair 71 — unit tests of src/lib/movementEvidence.ts (B1–B7) + the matcher hooks (B1 owner withdrawal, B6 payroll).
//   npm run test:movement-evidence      (synthetic data only)
import { M } from './r71/bundle.mjs'
const E = M.EV
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }
let n = 0
const mv = (o) => ({ id: o.id ?? `m${++n}`, source: o.src ?? 'bank', account_ref: o.acct ?? 'mizrahi-business', txn_date: o.d, charge_date: o.d, description: o.desc ?? 'העברה באינטרנט (י)', merchant_norm: o.mn ?? (o.desc ?? 'העברה באינטרנט').toLowerCase(), amount: o.a, kind: o.kind ?? 'spend', reference: o.ref ?? null, provider_note: o.note ?? null, category: o.cat ?? 'לא משויך' })
const fp = (o) => ({ id: o.id ?? `f${++n}`, txn_date: o.d, amount: o.a, reference: o.ref ?? null })
const ex = (o) => ({ id: o.id ?? `e${++n}`, doc_date: o.d, supplier: o.s ?? 'ספק', doc_number: o.no ?? '1', account_name: null, amount_total: o.a, vat: 0, removed_at: o.removed ?? null })

// ── B1 owner withdrawal ──
{
  const ms = [mv({ id: 'a', d: '2026-01-01', a: 700000, ref: '00824' }), mv({ id: 'b', d: '2026-01-05', a: 300000, ref: '1' }), mv({ id: 'c', d: '2026-01-05', a: 300000, ref: '2' }),
    mv({ id: 'd', d: '2026-02-01', a: 100000 }), mv({ id: 'e', d: '2026-03-01', a: 50000, ref: '77' }), mv({ id: 'f', d: '2026-03-01', a: 50000, src: 'max', acct: '9111' }), mv({ id: 'g', d: '2026-04-01', a: -50000 })]
  const fps = [fp({ id: 'x', d: '2026-01-01', a: 700000, ref: '824' }), fp({ id: 'y', d: '2026-01-05', a: 300000, ref: '2' }), fp({ id: 'z', d: '2026-02-02', a: 100000 }), fp({ id: 'w', d: '2026-03-02', a: 50000, ref: '77' }), fp({ id: 'v', d: '2026-04-01', a: 50000 })]
  const o = E.ownerTransfers(ms, fps)
  check('B1: same date + amount + אסמכתא (leading zeros ignored)', o.get('a'), { fingerprintId: 'x', sameRef: true })
  check('B1: two equal transfers on one day → the one with the same אסמכתא takes the only credit', [o.get('b') ?? null, o.get('c')], [null, { fingerprintId: 'y', sameRef: true }])
  check('B1: a day apart without the same אסמכתא → not an owner transfer', o.get('d') ?? null, null)
  check('B1: a day apart WITH the same אסמכתא → owner transfer', o.get('e'), { fingerprintId: 'w', sameRef: true })
  check('B1: card rows and credits are never candidates', [o.get('f') ?? null, o.get('g') ?? null], [null, null])
  check('B1: one credit is used once', [...o.values()].map((x) => x.fingerprintId).sort(), ['w', 'x', 'y'])
}
// ── B2 note ──
check('B2: "למי: <name>"', E.noteRecipient('למי: נועה פולק'), { to: 'נועה פולק', for: null })
check('B2: "למי: X עבור: Y"', E.noteRecipient('למי: Eyal Amar עבור: ארוחה'), { to: 'Eyal Amar', for: 'ארוחה' })
check('B2: "הועבר ל: X"', E.noteRecipient('הועבר ל: ישראל ישראלי'), { to: 'ישראל ישראלי', for: null })
check('B2: other notes are not a recipient', ['הוראת קבע', 'תשלום 2 מתוך 3', '', null].map(E.noteRecipient), [null, null, null, null])
// ── B3 Paperless candidate ──
{
  const m = mv({ id: 'r', d: '2026-03-10', a: 321100, desc: 'פירעון שיק (י)' })
  const exps = [ex({ id: 'p1', d: '2026-03-01', a: 321700, s: 'קרסו נדל"ן' }), ex({ id: 'p2', d: '2026-04-09', a: 321100 }), ex({ id: 'p3', d: '2026-04-10', a: 321100 }), ex({ id: 'p4', d: '2026-03-10', a: 322101 }), ex({ id: 'p5', d: '2026-03-10', a: 321100, removed: '2026-03-11' })]
  check('B3: within ₪10 and ±30 days (30 included, 31 / ₪10.01 / removed out)', E.paperlessCandidates(m, exps).map((e) => e.id), ['p2', 'p1'])
  check('B3: documents taken elsewhere are not offered', E.paperlessCandidates(m, exps, new Set(['p2'])).map((e) => e.id), ['p1'])
  check('B3: the line text', E.evidenceFor(m, { all: [m], expenses: [exps[0]], owner: new Map(), labels: new Map() }).lines.find((l) => l.kind === 'paperless').text.startsWith('ייתכן: קרסו נדל"ן · '), true)
}
// ── B4 recurrence ──
{
  const ms = [mv({ id: 'q1', d: '2026-01-01', a: 700000 }), mv({ id: 'q2', d: '2026-02-03', a: 700050 }), mv({ id: 'q3', d: '2026-03-30', a: 699950 }), mv({ id: 'q4', d: '2026-04-15', a: 700000 }), mv({ id: 'q5', d: '2026-05-01', a: 710000 }), mv({ id: 'q6', d: '2026-06-02', a: 700000 })]
  const r = E.recurrence(ms[5], ms, new Map([['q2', 'שכירות משרד'], ['q1', 'ישן']]))
  check('B4: ±₪1, ±3 days (31→1 wraps), other day / amount excluded', r && [r.count, r.since, r.day, r.ids], [4, '2026-01', 2, ['q1', 'q2', 'q3', 'q6']])
  check('B4: earlier labels, most recent first', r.earlierLabels, ['שכירות משרד', 'ישן'])
  check('B4: fewer than 3 → none', E.recurrence(ms[3], ms), null)
  const ev = E.evidenceFor(ms[5], { all: ms, expenses: [], owner: new Map(), labels: new Map([['q2', 'שכירות משרד']]) })
  check('B4/B7: the line + the label offered (never applied)', [ev.lines.find((l) => l.kind === 'recurrence').text, ev.suggestedLabel, ev.who], ['חוזר: 4 פעמים מאז 01/2026, בדרך כלל ב-2 לחודש · בעבר סימנת: שכירות משרד', 'שכירות משרד', null])
}
// ── B5 cheque ──
{
  const ch = (id, d, ref, a = 314100) => mv({ id, d, a, ref, desc: 'פירעון שיק (י)', mn: 'פירעון שיק' })
  const ms = [ch('c1', '2026-01-10', '2220015'), ch('c2', '2026-02-10', '2220016'), ch('c3', '2026-03-10', '2220018'), ch('c4', '2026-04-10', '2220025'), ch('c5', '2026-04-11', '2220019', 50000), ch('c6', '2026-05-10', '2229999')]
  check('B5: number + series (same amount, numbers within 30)', E.chequeInfo(ms[2], ms), { number: '2220018', series: { from: '2220015', to: '2220025', count: 4, amount: 314100, since: '2026-01' } })
  check('B5: alone → number only', E.chequeInfo(ms[5], ms), { number: '2229999', series: null })
  check('B5: not a cheque → null', E.chequeInfo(mv({ d: '2026-01-01', a: 1 }), ms), null)
  check('B5: the line', E.evidenceFor(ms[2], { all: ms, expenses: [], owner: new Map(), labels: new Map() }).lines.find((l) => l.kind === 'cheque').text.replace(/[\u200e\u200f\s]/g, ''), 'שיק2220018·סדרה2220015–2220025:4שיקיםשל3,141₪מ-01/2026')
}
// ── who / labels ──
{
  const m = mv({ id: 'w1', d: '2026-01-01', a: 700000 })
  const base = { all: [m], expenses: [], labels: new Map() }
  check('who: owner', E.evidenceFor(m, { ...base, owner: new Map([['w1', { fingerprintId: 'x', sameRef: true }]]) }).who, 'החשבון הפרטי שלך (משיכת בעלים)')
  check('who: Oren\'s label wins', E.evidenceFor(m, { ...base, owner: new Map([['w1', { fingerprintId: 'x', sameRef: true }]]), labels: new Map([['w1', 'אבא']]) }).who, 'אבא')
  check('who: BIT note', E.evidenceFor(mv({ d: '2026-01-01', a: 100, src: 'max', desc: 'העברה ב BIT', note: 'למי: נועה פולק' }), { ...base, owner: new Map() }).lines[0].text, 'למי: נועה פולק (BIT)')
  check('who: payroll', E.evidenceFor(mv({ d: '2026-01-09', a: 100, desc: 'תשלום משכורות באינטרנט' }), { ...base, owner: new Map() }).who, 'משכורות')
  check('every line says where it came from', E.evidenceFor(m, { ...base, owner: new Map([['w1', { fingerprintId: 'x', sameRef: false }]]) }).lines.every((l) => l.from.length > 0), true)
}
// ── matcher hooks ──
{
  const ms = [mv({ id: 'o1', d: '2026-01-01', a: 700000 }), mv({ id: 'o2', d: '2026-01-02', a: 500000 }), mv({ id: 'o3', d: '2026-01-09', a: 900000, desc: 'תשלום משכורות באינטרנט', cat: 'לא משויך' }), mv({ id: 'o4', d: '2026-01-03', a: 400000 })]
  const exps = [ex({ id: 'e4', d: '2026-01-03', a: 400000, s: 'אחר' })]
  const decs = [{ id: 'd1', movement_id: 'o4', paperless_expense_id: 'e4', decision: 'confirm_match', reason: null, created_at: '2026-12-12T10:00:00Z', revoked_at: null }]
  const r = M.reconcileExpenses({ movements: ms, expenses: exps, decisions: decs, aliases: [], ownerTransferIds: new Set(['o1', 'o4']) })
  const st = Object.fromEntries(r.movements.map((x) => [x.m.id, [x.status, x.why ?? null, x.auto ?? null]]))
  check('matcher B1: owner transfer → not required (auto)', st.o1, ['not_required', 'העברה לחשבון הפרטי (משיכת בעלים)', 'owner'])
  check('matcher B1: Oren\'s confirmed document wins over the owner rule', st.o4[0], 'documented')
  check('matcher B6: "תשלום משכורות" → not required (auto) even uncategorised', st.o3, ['not_required', 'משכורות', 'payroll'])
  check('matcher: unrelated transfer stays missing', st.o2[0], 'missing')
  const before = M.reconMonth(M.reconcileExpenses({ movements: ms, expenses: exps, decisions: decs, aliases: [] }), '2026-01'), after = M.reconMonth(r, '2026-01')
  check('matcher: without ownerTransferIds the owner row is missing (Repair 69 behaviour)', [before.missing, after.missing], [1200000, 500000])
  const p = M.reconcileExpenses({ movements: [mv({ id: 'pp', d: '2026-01-01', a: 700000 })], expenses: [], decisions: [{ id: 'x', movement_id: 'pp', paperless_expense_id: null, decision: 'private', reason: null, created_at: '2026-12-12T10:00:00Z', revoked_at: null }], aliases: [], ownerTransferIds: new Set(['pp']) })
  check('matcher: Oren\'s explicit "פרטי" still wins over the owner rule', p.movements[0].status, 'private')
}
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
