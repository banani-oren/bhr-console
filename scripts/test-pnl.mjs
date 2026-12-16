#!/usr/bin/env node
// Repair 78 — unit tests of the P&L: עידית's report parser (iditPnl.ts) on a SYNTHETIC fixture with the real layout (RTL
// columns, letter-spaced section titles, unlabelled section totals, a "רווח גולמי" row, repeated page header / footer,
// two pages), the validation (mismatch / parse error), the Paperless income rule, the console aggregation (suffix
// mapping, unmapped, payroll from the bank), the comparison flags, the diff reasons and the cash view.
// `npm run test:pnl`. Synthetic data only — no real amounts, accounts or numbers.
import { loadLibs } from './r78/bundle.mjs'

const L = await loadLibs(['pdfItems', 'iditPnl', 'pnlIncome', 'pnl'])
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { if (ok) pass++; else { fail++; console.log('FAIL', name, extra) } }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ── synthetic report in the real layout ──
const MONTH_X = [431, 395, 366, 332, 304, 275, 243, 211, 175, 147, 119, 84] // header centres ≈ the real report
const TOTAL_X = 32
const fmtTot = (v) => (v < 0 ? '-' : '') + Math.abs(v).toLocaleString('en-US')
function page(p, body) {
  const items = []
  const t = (str, x, y, w = str.length * 4) => items.push({ str, x, y, w, h: 9, page: p })
  t('TEST BUSINESS', 484, 825.5); t('(999)', 30, 825.5, 19)
  t('דף', 41, 796.2, 9); t(String(p), 30, 796.2, 4)
  t('דו"ח רווח והפסד', 237, 790.3); t('שנת המס 2031', 253, 778.6); t('09/12/2031', 11, 778.6, 41)
  t('ת א ו ר', 529, 725.5)
  const heads = ["ינו'", "פבר'", 'מרץ', "אפר'", 'מאי', 'יוני', 'יולי', "אוג'", "ספט'", "אוק'", "נוב'", "דצמ'"]
  heads.forEach((h, i) => t(h, MONTH_X[i] - 7, 725.5, 14)); t('סה"כ', TOTAL_X - 9, 725.5, 19)
  let y = 702
  for (const r of body) {
    if (r.title) for (const [i, part] of r.title.entries()) t(part, 520 - i * 45, y, 40)
    if (r.label) t(r.label, 460, y, 90)
    if (r.months) {
      r.months.forEach((v, i) => { const s = String(v); const w = s.length * 4; t(s, MONTH_X[i] - w / 2, y, w) })
      const s = fmtTot(r.total ?? r.months.reduce((a, b) => a + b, 0)); t(s, TOTAL_X + 9 - s.length * 2, y, s.length * 4)
    } else if (r.only != null) { const s = fmtTot(r.only); t(s, TOTAL_X - s.length * 2, y, s.length * 4) }
    y -= 12.5
  }
  t('משרד רואי חשבון לדוגמה', 225, 45.5, 116)
  return items
}
const inc = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200]
const buy = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50, 0]
const sal = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 0]
const sub = [5, 0, 5, 0, 5, 0, 5, 0, 5, 0, 5, 0]
const off = [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]
const offAi = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 7]
const car = [0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0]
const neg = (a) => a.map((v) => -v)
const add = (...xs) => xs[0].map((_, i) => xs.reduce((s, x) => s + x[i], 0))
const net = inc.map((v, i) => v - buy[i] - sal[i] - sub[i] - off[i] - offAi[i] - car[i])
function fixture({ breakTotal = false } = {}) {
  const adminTot = neg(add(off, offAi))
  if (breakTotal) adminTot[3] -= 40
  return [
    ...page(1, [
      { title: ['ה כ נ ס ו ת'] }, { label: 'הכנסות ממתן שירותים', months: inc }, { months: inc },
      { label: 'עלות המכירות והשירותים' }, { label: 'קניות סחורה', months: buy }, { months: neg(buy) },
      { label: 'רווח גולמי', only: inc.reduce((a, b) => a + b) - 50 },
      { title: ['ש כ ר', 'ע ב ו ד ה'] }, { label: 'שכר עבודה', months: sal }, { label: 'עבודות חוץ / קבלני משנה', months: sub }, { months: neg(add(sal, sub)) },
      { label: 'הוצאות הנהלה וכלליות' }, { label: 'משרדיות', months: off },
    ]),
    ...page(2, [
      { label: 'משרדיות - AI TESTCO', months: offAi }, { months: adminTot },
      { label: 'הוצאות אחזקת רכב' }, { label: 'אחזקת רכב', months: car }, { months: neg(car) },
      { label: 'רווח )הפסד( נקי', months: net },
    ]),
  ]
}

// parser
const p = L.parseIditPnl(fixture())
check('parse: ok', p.status === 'ok', p.error ?? '')
check('parse: tax year / as-of from the header', p.taxYear === 2031 && p.asOf === '2031-12-09', `${p.taxYear} ${p.asOf}`)
const lines = p.lines.filter((l) => l.kind === 'line')
check('parse: 7 account lines (no "רווח גולמי", no page header / footer)', lines.length === 7, lines.map((l) => l.account).join(','))
check('parse: letter-spaced titles collapsed', eq([...new Set(lines.map((l) => l.section))], ['הכנסות', 'עלות המכירות והשירותים', 'שכר עבודה', 'הוצאות הנהלה וכלליות', 'הוצאות אחזקת רכב']))
check('parse: a section continues on page 2', lines.find((l) => l.account === 'משרדיות - AI TESTCO')?.section === 'הוצאות הנהלה וכלליות')
check('parse: months in their columns', eq(lines.find((l) => l.account === 'קניות סחורה').amounts, buy) && eq(lines.find((l) => l.account === 'הכנסות ממתן שירותים').amounts, inc))
check('parse: the December column', lines.find((l) => l.account === 'משרדיות - AI TESTCO').amounts[11] === 7)
check('parse: total column with thousands separator', lines.find((l) => l.account === 'הכנסות ממתן שירותים').total === 7800)
check('parse: section totals (unlabelled rows), signed as printed', p.lines.filter((l) => l.kind === 'section_total').length === 5 && p.lines.find((l) => l.kind === 'section_total' && l.section === 'שכר עבודה').total === -(sal.reduce((a, b) => a + b) + 30))
const n = p.lines.find((l) => l.kind === 'net')
check('parse: net line with reversed parentheses', n && eq(n.amounts, net), JSON.stringify(n))
check('parse: every check passes', p.checks.length > 40 && p.checks.every((c) => c.ok))
check('parse: the page header "(999)" is not a number', !p.lines.some((l) => l.amounts.includes(-999) || l.total === -999))
const bad = L.parseIditPnl(fixture({ breakTotal: true }))
check('validation: a section total that does not add up → mismatch', bad.status === 'mismatch' && /לא נקלט — סכומים לא תואמים/.test(bad.error) && /הוצאות הנהלה וכלליות/.test(bad.error), bad.error)
check('validation: the failing check names the month', bad.checks.some((c) => !c.ok && c.month === 4))
const noHead = L.parseIditPnl(fixture().filter((i) => !/^(ינו|פבר|מרץ|אפר|מאי|יוני|יולי|אוג|ספט|אוק|נוב|דצמ)/.test(i.str)))
check('parse error: no month header', noHead.status === 'parse_error' && /כותרת/.test(noHead.error))
check('parse error: empty PDF (scanned)', L.parseIditPnl([]).status === 'parse_error')
check('amounts: (1,234) / -1,234 / 1,234- / text', L.parseAmount('(1,234)') === -1234 && L.parseAmount('-1,234') === -1234 && L.parseAmount('1,234-') === -1234 && L.parseAmount('123-45-678') === null && L.parseAmount('abc') === null)

// Paperless income
const doc = (t, amt, extra = {}) => ({ sDocumentID: 'd' + Math.random(), dt: '2031-03-05T00:00:00', sDocNumber: '1', iAmount100: amt, iVAT100: 0, sClientID: 'c1', sClientName: 'לקוח', sInvoiceType: t, ...extra })
check('income: expense document (no client) → null', L.mapIncomeDoc({ ...doc('InvoiceReceipt', 100), sClientID: undefined }) === null)
check('income: InvoiceReceipt / Invoice / Refund count; Bill / Receipt do not', ['InvoiceReceipt', 'Invoice', 'Refund'].every(L.countsAsIncome) && !L.countsAsIncome('Bill') && !L.countsAsIncome('Receipt'))
check('income: amount in shekels before VAT', L.mapIncomeDoc(doc('Refund', -990000)).amount_ex_vat === -9900)

// console aggregation
const iditAccounts = lines.map((l) => l.account).concat(['שכירות - נכסים', 'טלפון נייד - הוט', 'טלפון נייד'])
const map = new Map([['קניות סחורה', 'עלות המכירות והשירותים'], ['משרדיות', 'הוצאות הנהלה וכלליות'], ['משרדיות - AI TESTCO', 'הוצאות הנהלה וכלליות'], ['שכירות', 'הוצאות הנהלה וכלליות'], ['שכירות - נכסים', 'הוצאות הנהלה וכלליות'], ['טלפון נייד', 'הוצאות הנהלה וכלליות'], ['טלפון נייד - הוט', 'הוצאות הנהלה וכלליות'], ['שכר עבודה', 'שכר עבודה'], ['נלוות לשכר עבודה', 'שכר עבודה'], ['ביטוח לאומי מעביד', 'שכר עבודה']])
check('mapping: supplier suffix', L.resolveAccount('משרדיות', 'TestCo AI Ltd', iditAccounts) === 'משרדיות - AI TESTCO')
check('mapping: no suffix match → the tag', L.resolveAccount('משרדיות', 'ספק אחר', iditAccounts) === 'משרדיות')
check('mapping: a tag shown with ONE suffix only → that account', L.resolveAccount('שכירות', 'משכיר', iditAccounts) === 'שכירות - נכסים')
check('mapping: Hebrew supplier word', L.resolveAccount('טלפון נייד', 'הוט מובייל בע"מ', iditAccounts) === 'טלפון נייד - הוט' && L.resolveAccount('טלפון נייד', 'פרטנר', iditAccounts) === 'טלפון נייד')
const income = [
  { id: 'i1', doc_date: '2031-01-10', doc_type: 'InvoiceReceipt', doc_number: '1', client_name: 'א', amount: 10000 },
  { id: 'i2', doc_date: '2031-02-10', doc_type: 'Refund', doc_number: '2', client_name: 'א', amount: -3000 },
  { id: 'i3', doc_date: '2031-02-11', doc_type: 'Bill', doc_number: '3', client_name: 'א', amount: 99900 },
  { id: 'i4', doc_date: '2030-12-31', doc_type: 'InvoiceReceipt', doc_number: '4', client_name: 'א', amount: 55500 },
]
const expenses = [
  { id: 'e1', doc_date: '2031-01-05', account_name: 'משרדיות', supplier: 'TestCo AI', doc_number: 'x', amount: 10000 },
  { id: 'e2', doc_date: '2031-01-06', account_name: 'משרדיות', supplier: 'נייר בע"מ', doc_number: 'y', amount: 30000 },
  { id: 'e3', doc_date: '2031-01-07', account_name: 'תגית חדשה', supplier: 'ספק', doc_number: 'z', amount: 700 },
  { id: 'e4', doc_date: '2031-01-08', account_name: 'משרדיות', supplier: 'נמחק', doc_number: 'w', amount: 900, removed_at: '2031-02-01' },
]
const mv = (id, date, category, description, amount, kind = 'spend', source = 'bank') => ({ id, source, kind, category, txn_date: date, charge_date: date, description, merchant_norm: description, amount })
const movements = [
  mv('m1', '2031-02-09', 'שכר', 'תשלום משכורות', 500000), mv('m2', '2031-01-09', 'שכר', 'תשלום משכורות', 400000),
  mv('m3', '2031-02-10', 'פנסיה וקופות', 'קרן פנסיה', 60000),
  mv('b1', '2031-02-15', 'מסים ורשויות', 'המוסד לביטוח לאומי', 700000, 'spend', 'card'), mv('b2', '2031-03-15', 'מסים ורשויות', 'המוסד לביטוח לאומי', 700000, 'spend', 'card'),
  mv('b3', '2031-03-16', 'מסים ורשויות', 'המוסד לביטוח לאומי', 90000, 'spend', 'card'),
  mv('v1', '2031-03-15', 'מסים ורשויות', 'גביית מע"מ אינטרנט', 120000, 'spend', 'card'),
  mv('s1', '2031-03-01', null, 'סופר', 11800, 'spend', 'card'), mv('o1', '2031-03-02', null, 'העברה לבעלים', 200000),
  mv('k1', '2031-03-10', null, 'חיוב כרטיס', 300000, 'card_settlement'), mv('l1', '2031-03-11', 'הלוואות (החזר קרן)', 'הלוואה', 100000),
]
const pnl = L.buildConsolePnl({ year: 2031, income, expenses, movements, map, iditAccounts })
const acct = (name) => pnl.sections.flatMap((s) => s.accounts).find((a) => a.account === name)
check('income: Jan 10000, Feb refund −3000, Bill + other year ignored', eq(acct('הכנסות ממתן שירותים').months.slice(0, 3), [10000, -3000, 0]) && acct('הכנסות ממתן שירותים').total === 7000)
check('expenses: suffix account', acct('משרדיות - AI TESTCO').months[0] === 10000 && acct('משרדיות').months[0] === 30000)
check('expenses: removed document ignored', acct('משרדיות').total === 30000)
check('expenses: unknown tag → "לא ממופה"', acct('תגית חדשה').section === L.UNMAPPED_SECTION && pnl.sections.at(-1).name === L.UNMAPPED_SECTION)
check('payroll: salary paid 09/02 → January (משוער)', acct('שכר עבודה').months[0] === 500000 && acct('שכר עבודה').estimated && acct('שכר עבודה').total === 500000)
check('payroll: the 2030-12 salary (paid 01/2031) is not 2031', !acct('שכר עבודה').items.flat().some((i) => i.id === 'm2'))
check('payroll: pension → נלוות', acct('נלוות לשכר עבודה').months[0] === 60000)
check('payroll: the repeating BL amount = self-employed advance, excluded; the other → employer BL', acct('ביטוח לאומי מעביד').total === 90000 && acct('ביטוח לאומי מעביד').months[1] === 90000)
check('totals: income − expenses = net', pnl.totals.net === pnl.totals.income - pnl.totals.expenses)
check('drill: every cell keeps its documents', acct('משרדיות - AI TESTCO').items[0][0].id === 'e1')

// compare
check('flag: |Δ| > ₪50', L.cmpCell(20000, 14000).flagged && !L.cmpCell(10000, 9900).flagged)
check('flag: > 5% of a small amount', L.cmpCell(2200, 2000).flagged && !L.cmpCell(2090, 2000).flagged)
check('flag: rounding below ₪1 never flagged', !L.cmpCell(12345, 12300).flagged)
check('flag: no Idit value → never flagged', !L.cmpCell(99999, null).flagged)
const c0 = L.compareWithIdit(pnl, null)
check('compare: without a report every idit is null', c0.sections.every((s) => s.rows.every((r) => r.cells.every((c) => c.idit === null))))
const idit = [
  { section: 'הכנסות', account: 'הכנסות ממתן שירותים', kind: 'line', amounts: [100, -30, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], total: 70 },
  { section: 'הוצאות הנהלה וכלליות', account: 'משרדיות', kind: 'line', amounts: [0, 300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], total: 300 },
  { section: 'הוצאות הנהלה וכלליות', account: 'משרדיות - AI TESTCO', kind: 'line', amounts: [100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], total: 100 },
  { section: 'הוצאות הנהלה וכלליות', account: 'שכירות - נכסים', kind: 'line', amounts: [0, 0, 0, 900, 0, 0, 0, 0, 0, 0, 0, 0], total: 900 },
  { section: 'הוצאות הנהלה וכלליות', account: 'פרסום', kind: 'line', amounts: [700, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], total: 700 },
  { section: 'רווח (הפסד) נקי', account: 'רווח (הפסד) נקי', kind: 'net', amounts: [-800, -330, 0, -900, 0, 0, 0, 0, 0, 0, 0, 0], total: -2030 },
]
const pnl2 = L.buildConsolePnl({ year: 2031, income, expenses: [...expenses, { id: 'e9', doc_date: '2031-01-20', account_name: 'קידום', supplier: 'מודעות', doc_number: 'q', amount: 70000 }], movements: [], map: new Map([...map, ['קידום', 'הוצאות הנהלה וכלליות']]), iditAccounts: idit.filter((l) => l.kind === 'line').map((l) => l.account) })
const cmp = L.compareWithIdit(pnl2, idit)
const row = (a) => cmp.sections.flatMap((s) => s.rows).find((r) => r.account === a)
check('compare: income identical → no flag', row('הכנסות ממתן שירותים').cells.every((c) => !c.flagged))
check('compare: idit in agorot', row('משרדיות').cells[1].idit === 30000)
check('compare: console-only account has idit 0', row('קידום').inIdit === false && row('קידום').cells[0].idit === 0)
check('compare: idit-only account', row('שכירות - נכסים').inConsole === false && row('שכירות - נכסים').cells[3].idit === 90000)
check('compare: printed net used for עידית', cmp.net[3].idit === -90000 && cmp.totals.net.idit === -203000)
check('compare: YTD', L.ytd(cmp.income, 1).console === 7000 && L.ytd(cmp.income, 1).idit === 7000)
const ctx = { year: 2031, vatBp: 1800, missing: [{ id: 'mm', date: '2031-04-03', merchant: 'משכיר', amount: 106200 }], pending: [{ date: '2031-04-05', subject: 'fwd' }] }
const rs = (a, m) => L.diffReasons(cmp, row(a), m, ctx).map((r) => r.kind)
check('reason: timing (Jan console ↔ Feb idit, משרדיות)', rs('משרדיות', 0).includes('timing') && rs('משרדיות', 1).includes('timing'), JSON.stringify(rs('משרדיות', 0)))
check('reason: mapping (פרסום at עידית ↔ קידום in the console)', rs('פרסום', 0).includes('mapping') && L.diffReasons(cmp, row('פרסום'), 0, ctx)[0].text.includes('קידום'))
check('reason: missing invoice — a recon movement of the same amount (ex VAT) + link', rs('שכירות - נכסים', 3).includes('missing_invoice') && L.diffReasons(cmp, row('שכירות - נכסים'), 3, ctx).find((r) => r.kind === 'missing_invoice').link === '/cashflow?tab=recon&rm=2031-04')
check('reason: pending queue', rs('שכירות - נכסים', 3).includes('pending'))
check('reason: no flag → no reason', L.diffReasons(cmp, row('הכנסות ממתן שירותים'), 0, ctx).length === 0)
const pr = L.compareWithIdit(L.buildConsolePnl({ year: 2031, income: [], expenses: [], movements, map, iditAccounts: ['שכר עבודה'] }), [{ section: 'שכר עבודה', account: 'שכר עבודה', kind: 'line', amounts: [1000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], total: 1000 }])
check('reason: payroll = estimated source, never a mapping pair', (() => { const r = pr.sections.flatMap((s) => s.rows).find((x) => x.account === 'שכר עבודה'); const k = L.diffReasons(pr, r, 0, ctx).map((x) => x.kind); return k.includes('estimated') && !k.includes('mapping') })())

// cash view
const cash = L.buildCashPnl({ year: 2031, paid: [{ id: 'p1', payment_date: '2031-03-04', amount: 50000, client_name: 'א', transaction_id: null }, { id: 'p2', payment_date: '2030-03-04', amount: 1, client_name: 'א', transaction_id: null }], movements, ownerIds: new Set(['o1']) })
const cacc = (n) => cash.sections.flatMap((s) => s.accounts).find((a) => a.account === n)
check('cash: collected income by payment date', cacc(L.CASH_INCOME_ACCOUNT).months[2] === 50000 && cacc(L.CASH_INCOME_ACCOUNT).total === 50000)
check('cash: excludes card settlement, owner withdrawal, loan principal, VAT', !cash.sections.flatMap((s) => s.accounts).flatMap((a) => a.items.flat()).some((i) => ['k1', 'o1', 'l1', 'v1'].includes(i.id)))
check('cash: uncategorised → "לא משויך"; card by charge date', cacc('לא משויך').months[2] === 11800)
check('cash: payroll by its own date (no shift)', cacc('שכר').months[1] === 500000 && cacc('שכר').months[0] === 400000)

console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
