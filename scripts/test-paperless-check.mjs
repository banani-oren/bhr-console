// Repair 86 — unit tests of "בדוק מה חדש בפייפרלס": new-document list (planExpenseSync), the 7-minute wait, titles, outcome per
// document (read off the real matcher). Synthetic data only.   npm run test:paperless-check
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const entry = resolve('src/lib/__r86_entry.ts')
writeFileSync(entry, "export * from './paperlessCheck'\nexport * from './paperlessExpenses'\nexport { reconcileExpenses } from './expenseMatch'\n")
const file = `${(process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')}/r86.bundle.mjs`
try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
let pass = 0, fail = 0
const check = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }

// ── planExpenseSync.newDocuments ──
const W = { from: '2026-01-01', to: '2026-12-26' }
const doc = (id, d) => M.mapExpenseDoc({ sDocumentID: id, dt: d + 'T00:00:00', sDocNumber: 'N' + id, iAmount100: 10000, iVAT100: 1800, sSupplierName: 'ספק ' + id })
const ex = (id, o = {}) => ({ id: 'row-' + id, paperless_doc_id: id, doc_date: '2026-10-02', removed_at: null, source: 'api', ...o })
{
  const p = M.planExpenseSync([ex('a'), ex('r', { removed_at: '2026-11-01' })], [doc('a', '2026-10-02'), doc('n1', '2026-11-05'), doc('n2', '2026-12-20'), doc('r', '2026-10-02')], W)
  check('new documents: newest first; stored and restored ones are not new', p.newDocuments.map((d) => d.paperless_doc_id), ['n2', 'n1'])
  check('… exactly the five agreed fields', p.newDocuments[0], { paperless_doc_id: 'n2', doc_date: '2026-12-20', supplier: 'ספק n2', doc_number: 'Nn2', amount_total: '118.00' })
  check('… counters unchanged (inserted 2, updated 2, restore 1)', [p.inserted, p.updated, p.restore, p.remove], [2, 2, ['row-r'], []])
  check('nothing new → empty list', M.planExpenseSync([ex('a')], [doc('a', '2026-10-02')], W).newDocuments, [])
  const many = Array.from({ length: 130 }, (_, i) => doc('m' + String(i).padStart(3, '0'), `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`))
  const q = M.planExpenseSync([], many, W)
  check('over 100: list cut at 100, inserted stays the true total', [q.newDocuments.length, q.inserted], [100, 130])
  check('… and it keeps the newest', [q.newDocuments[0].doc_date, q.newDocuments[99].doc_date], [many[129].doc_date, many[30].doc_date])
  check('… the upsert still carries every document, in the original order', q.upsert === many, true)
}
// ── cooldown ──
const T = Date.parse('2026-12-26T10:00:00Z'), at = (s) => new Date(T - s * 1000).toISOString()
check('no call ever → no wait', M.cooldownMinutes(null, T), 0)
check('just called → 7', M.cooldownMinutes(at(0), T), 7)
check('1 second ago → still 7', M.cooldownMinutes(at(1), T), 7)
check('61 seconds ago → 6', M.cooldownMinutes(at(61), T), 6)
check('6:01 ago → 1', M.cooldownMinutes(at(361), T), 1)
check('6:59 ago → 1', M.cooldownMinutes(at(419), T), 1)
check('exactly 7:00 ago → 0', M.cooldownMinutes(at(420), T), 0)
check('days ago → 0', M.cooldownMinutes(at(400000), T), 0)
check('server clock ahead of this computer → never more than 7', M.cooldownMinutes(at(-300), T), 7)
check('Postgres timestamp format is read', M.cooldownMinutes('2026-12-26 09:58:30.123456+00', T), 6)
check('unreadable time → no wait', M.cooldownMinutes('x', T), 0)
check('wait text', M.cooldownText(3), 'אפשר לבדוק שוב בעוד 3 דק׳')
// ── titles / texts ──
check('title 0', M.resultTitle(0), 'אין מסמכים חדשים בפייפרלס')
check('title 1', M.resultTitle(1), 'נמצא מסמך חדש אחד בפייפרלס')
check('title 12', M.resultTitle(12), 'נמצאו 12 מסמכים חדשים בפייפרלס')
check('removed line', [M.removedText(1), M.removedText(4)], ['מסמך אחד נמחק בפייפרלס', '4 מסמכים נמחקו בפייפרלס'])
check('iCode 5 text', M.checkErrorText({ code: 'busy', error: 'x' }), 'פייפרלס עמוסה כרגע. אפשר לנסות שוב בעוד כ-7 דקות')
check('other errors keep the server text', M.checkErrorText({ code: 'empty', error: 'רשימה ריקה' }), 'רשימה ריקה')
// ── outcome per document, through the real matcher ──
const mv = (id, d, amount, name) => ({ id, source: 'max', account_ref: '9086', txn_date: d, charge_date: d, description: name, merchant_norm: name, amount, kind: 'spend', category: null, original_currency: null, original_amount: null, provider_category: null })
const e = (id, d, amount_total, supplier) => ({ id, doc_date: d, supplier, doc_number: id, amount_total, vat: 0, removed_at: null })
const R = M.reconcileExpenses({ movements: [mv('m1', '2026-11-30', 23600, 'אופיס דיפו'), mv('m2', '2026-11-12', 50000, 'מפעל הדפוס')],
  expenses: [e('e1', '2026-12-01', 23600, 'אופיס דיפו'), e('e2', '2026-11-11', 55000, 'מפעל הדפוס'), e('e3', '2026-10-09', 99900, 'ספק ללא תשלום'), e('e4', '2026-10-10', 88800, 'ספק מזומן')],
  decisions: [{ id: 'd1', movement_id: null, paperless_expense_id: 'e4', decision: 'cash', reason: null, revoked_at: null }], aliases: [] })
check('matched → payment date; opens the PAYMENT month, whole view for the visit', M.docOutcome(R, 'e1'), { text: 'הותאם לתשלום מ-30/11/2026', status: 'matched', target: { rm: '2026-11', row: 'm1', show: 'all' } })
check('suggested → waits for Oren; visible in both views', M.docOutcome(R, 'e2'), { text: 'התאמה מוצעת, ממתינה לאישור שלך', status: 'suggested', target: { rm: '2026-11', row: 'm2' } })
check('no payment → the document month', M.docOutcome(R, 'e3'), { text: 'לא נמצא תשלום', status: 'no_payment', target: { rm: '2026-10', doc: 'e3' } })
check('any other status keeps the recon label', M.docOutcome(R, 'e4').text, 'מזומן')
check('several payments → the first one + how many more', M.docOutcome({ movements: [{ m: mv('b', '2026-11-05', 1, 'x') }, { m: mv('a', '2026-10-05', 1, 'x') }], expenses: [{ e: e('k', '2026-10-01', 2, 'x'), status: 'matched', movementIds: ['b', 'a'] }] }, 'k').text, 'הותאם לתשלום מ-05/10/2026 ועוד 1')
check('unknown document → null', M.docOutcome(R, 'zz'), null)
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
