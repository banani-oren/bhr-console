#!/usr/bin/env node
// Repair 68 — unit tests of the bank / card parsers (src/lib/financeImport.ts). `npm run test:finance-import`.
// SYNTHETIC fixtures only (fake account 999-000xxx, fake cards 9xxx) — never a real file, account or card.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r68-test-entry.ts`, `export * from '${root}/src/lib/financeImport.ts'\n`)
execSync(`npx rolldown "${tmp}/r68-test-entry.ts" --format esm --platform node -o "${tmp}/r68-test.bundle.mjs"`, { stdio: 'pipe' })
const F = await import(pathToFileURL(`${tmp}/r68-test.bundle.mjs`).href + '?t=' + Date.now())
let fails = 0, passes = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) passes++; else fails++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got=${JSON.stringify(got)}\n     want=${JSON.stringify(want)}`}`)
}
const OPTS = { businessAccountSuffix: '769', privateCards: ['9333'] }

// ── bank (HTML saved as .xls) ──
const tr = (...c) => `<tr>${c.map((x) => `<td style='x'>${x}</td>`).join('')}</tr>`
const bankHtml = (acct, extraRows = []) => '﻿<html dir="rtl"><body><table>' + tr('<b>יתרה ותנועות בחשבון</b>') + tr('<b>מספר חשבון:</b>', `${acct} ישראל ישראלי`) + '</table><table>' +
  tr('יתרה בחשבון: ', ' -1,234.56', ' לתאריך -', '12/12/26 14:24') + tr('מסגרת אשראי: ', ' 90,000.00 ') + tr('<b> תאריך</b>', '<b>תאריך ערך</b>', '<b>סוג תנועה</b>', '<b>זכות</b>', '<b>חובה</b>', '<b>יתרה בש"ח</b>', '<b>אסמכתא</b>') +
  [tr(' 01/12/26', '&nbsp;', 'הרשאה מקס איט פיננס(י)', '&nbsp;', ' 1,000.00', '&nbsp;', '1'),
   tr(' 01/12/26', '&nbsp;', 'ריבית עו&quot;ש', '&nbsp;', ' 50.00', '&nbsp;', '2'),
   tr(' 01/12/26', '&nbsp;', 'ריבית עו&quot;ש', '&nbsp;', ' 50.00', '&nbsp;', '2'),
   tr(' 02/12/26', '&nbsp;', 'לקוח משלם (י)', ' 5,900.00', '&nbsp;', '-100.00', '3'),
   tr(' 03/12/26', '&nbsp;', 'קניית  הראל כס מגמ ריב', '&nbsp;', ' 3,000.00', '&nbsp;', '4'),
   tr(' 04/12/26', '&nbsp;', 'מכירת הראל כס מגמ ריב', ' 9,000.99', '&nbsp;', '&nbsp;', '5'),
   tr(' 05/12/26', '&nbsp;', 'ויזה כא&quot;ל (י)', '&nbsp;', ' 300.00', '&nbsp;', '6'), ...extraRows,
   tr(' '), tr('<b>תנועות היום</b>'), tr(' 12/12/26', '&nbsp;', 'תנועה לא סופית', '&nbsp;', ' 777.00', '&nbsp;', '9')].join('') + '</table></body></html>'
const b = F.parseBankHtml(bankHtml('999-000769'), OPTS)
check('bank: business account parsed', [b.status, b.source, b.movements.length], ['ok', 'bank', 7])
check('bank: balance + its date', b.balance, { as_of: '2026-12-12', amount_agorot: -123456 })
check('bank: kinds (card settlement · spend · income · fund purchase/redemption = transfer)', b.movements.map((m) => m.kind), ['card_settlement', 'spend', 'spend', 'income', 'transfer', 'transfer', 'card_settlement'])
check('bank: amounts — debit > 0, credit < 0 (agorot)', b.movements.map((m) => m.amount_agorot), [100000, 5000, 5000, -590000, 300000, -900099, 30000])
check('bank: "תנועות היום" tail ignored', b.movements.some((m) => m.description.includes('לא סופית')), false)
check('bank: two identical rows on one day → two distinct keys (…|1, …|2)', b.movements.filter((m) => m.description.startsWith('ריבית')).map((m) => m.dedupe_key.split('|').pop()), ['1', '2'])
check('bank: entities decoded, merchant normalised', [b.movements[1].description, b.movements[0].merchant_norm], ['ריבית עו"ש', 'הרשאה מקס איט פיננס'])
check('bank: account_ref never the account number', [...new Set(b.movements.map((m) => m.account_ref))], ['mizrahi-business'])
check('bank: PRIVATE account → skipped whole, nothing stored', (({ status, movements }) => [status, movements.length])(F.parseBankHtml(bankHtml('999-000390'), OPTS)), ['private', 0])
check('bank: empty business suffix fails closed (private)', F.parseBankHtml(bankHtml('999-000769'), { businessAccountSuffix: '' }).status, 'private')
check('bank: not a statement → unparsed', F.parseBankHtml('<html><table><tr><td>x</td></tr></table></html>', OPTS).status, 'unparsed')

// ── MAX ──
const MH = ['תאריך עסקה', 'שם בית העסק', 'קטגוריה', '4 ספרות אחרונות של כרטיס האשראי', 'סוג עסקה', 'סכום חיוב', 'מטבע חיוב', 'סכום עסקה מקורי', 'מטבע עסקה מקורי', 'תאריך חיוב', 'הערות']
const maxSheets = [
  { name: 'עסקאות במועד החיוב', rows: [['כל המשתמשים (1)'], ['כל הכרטיסים (2)'], ['12/2026'], MH,
    ['01-11-2026', 'שניצל', 'מסעדות, קפה וברים', '9111', 'רגילה', 69, '₪', 69, '₪', '15-12-2026', ''],
    ['01-11-2026', 'שניצל', 'מסעדות, קפה וברים', '9111', 'רגילה', 69, '₪', 69, '₪', '15-12-2026', ''],
    ['02-11-2026', 'זיכוי חנות', 'אופנה', '9111', 'זיכוי', -50.5, '₪', -50.5, '₪', '15-12-2026', ''],
    ['15-11-2026', 'יתרת עסקות מצטברת', 'מוצרי אשראי', '9111', 'העברה לסל מצטבר', 1000, '₪', 1000, '₪', '15-12-2026', ''],
    ['15-11-2026', 'יתרת אשראי מתגלגל', 'מוצרי אשראי', '9111', 'אשראי', 2000, '₪', 2000, '₪', '15-12-2026', ''],
    ['03-11-2026', 'פרטי', 'מזון', '9333', 'רגילה', 10, '₪', 10, '₪', '15-12-2026', '']] },
  { name: 'עסקאות שאושרו וטרם נקלטו', rows: [['x'], ['x'], ['12/2026'], MH, ['10-12-2026', 'ממתין', 'x', '9111', 'רגילה', 5, '₪', 5, '₪', '', '']] },
  { name: 'עסקאות חו"ל ומט"ח', rows: [['x'], ['x'], ['12/2026'], MH, ['05-11-2026', 'OPENAI *CHATGPT', 'חשמל ומחשבים', '9111', 'חיוב עסקות מיידי', 199.12, '₪', 60, '$', '07-11-2026', '']] },
]
const mx = F.parseMax(maxSheets, OPTS)
check('MAX: rows (pending sheet skipped, private card dropped)', [mx.status, mx.movements.length, mx.privateRows], ['ok', 6, 1])
check('MAX: balance rows are balance_row, never spend', mx.movements.filter((m) => m.kind === 'balance_row').map((m) => m.description), ['יתרת עסקות מצטברת', 'יתרת אשראי מתגלגל'])
check('MAX: rolling credit snapshot kept', mx.rolling, [{ card: '9111', charge_date: '2026-12-15', amount_agorot: 200000 }])
check('MAX: refund is negative', mx.movements.find((m) => m.description === 'זיכוי חנות').amount_agorot, -5050)
check('MAX: foreign currency — ILS charged, original $60 kept, own charge date', (({ amount_agorot, currency, original_amount_agorot, original_currency, charge_date }) => [amount_agorot, currency, original_amount_agorot, original_currency, charge_date])(mx.movements.find((m) => m.description.startsWith('OPENAI'))), [19912, 'ILS', 6000, 'USD', '2026-11-07'])
check('MAX: only last 4 digits as account_ref', [...new Set(mx.movements.map((m) => m.account_ref))], ['9111'])
check('MAX: all rows private → private file', F.parseMax([{ name: 'עסקאות במועד החיוב', rows: [['x'], ['x'], ['x'], MH, ['03-11-2026', 'פרטי', 'מזון', '9333', 'רגילה', 10, '₪', 10, '₪', '15-12-2026', '']] }], OPTS).status, 'private')
// duplicate exports → identical keys → one row after buildImport
const imp = F.buildImport([{ path: 'MAX/a.xlsx', parsed: mx }, { path: 'MAX/b.xlsx', parsed: F.parseMax(maxSheets, OPTS) }], [], 'U')
check('duplicate MAX exports → each row once (identical keys), the in-file twin kept', [imp.stats.rows_parsed, imp.stats.rows_unique, imp.stats.rows_duplicate_in_files], [12, 6, 6])

// ── Cal ──
const calSheet = (acctText, card, rows) => [{ name: `מזרחי-טפחות ${acctText}`, rows: [[`פירוט עסקאות לחשבון מזרחי-טפחות ${acctText} לכרטיס ויזה זהב המסתיים ב-${card}`], [null], ['עסקאות לחיוב ב-10/12/2026: 1,000.00 ₪'], ['עסקאות בחיוב מיידי 63.61 ₪'],
  ['תאריך\r\nעסקה', 'שם בית עסק', 'סכום\r\nעסקה', 'סכום\r\nחיוב', 'סוג\r\nעסקה', 'ענף', 'הערות'], ...rows, [null], ['את המידע המלא…']] }]
const cal = F.parseCal(calSheet('999-000769', '9222', [[46330, 'מסעדה', 100, 100, 'רגילה', 'מסעדות', null], [46331, 'CLAUDE.AI SUBSCRIPTION', 20, 63.61, 'רגילה', 'תקשורת ומחשבים', 'עסקה בחיוב מיידי'], [46332, 'זיכוי', -30, -30, 'זיכוי', 'אופנה', null]]), OPTS)
check('Cal: business card parsed, charge date from the header', [cal.status, cal.movements.length, cal.movements[0].charge_date, cal.movements[0].txn_date], ['ok', 3, '2026-12-10', '2026-11-04'])
check('Cal: "עסקה בחיוב מיידי" leaves the bank 2 days after the purchase', [cal.movements[1].txn_date, cal.movements[1].charge_date, cal.movements[1].original_currency], ['2026-11-05', '2026-11-07', 'FX'])
check('Cal: refund negative; provider category = ענף', [cal.movements[2].amount_agorot, cal.movements[0].provider_category], [-3000, 'מסעדות'])
check('Cal: card on the PRIVATE account → skipped', F.parseCal(calSheet('999-000390', '9444', [[46330, 'x', 1, 1, 'רגילה', 'x', null]]), OPTS).status, 'private')
check('Cal: "(n)" copies of the same charge → same keys', F.parseCal(calSheet('999-000769', '9222', [[46330, 'מסעדה', 100, 100, 'רגילה', 'מסעדות', null]]), OPTS).movements[0].dedupe_key, cal.movements[0].dedupe_key)

// ── Amex ──
const amexSheets = [{ name: 'פירוט עסקאות', rows: [[null], ['פירוט עסקאות', null, 'דצמבר 2026'], [null], ['AMEX PLATINUM - 9555', null, null, null, null, null, null, '₪ 2,000'], ['על שם', null, null, null, null, null, null, 'לחיוב ב-10.12'], [null], ['עסקאות למועד חיוב'],
  ['תאריך רכישה', 'שם בית עסק', 'סכום עסקה', 'מטבע עסקה', 'סכום חיוב', 'מטבע חיוב', "מס' שובר", 'פירוט נוסף'],
  ['05.12.26', 'TM *TICKETMASTERUK', 555.9, '£', 2428.31, '₪', '#1', 'אתר חו"ל'], ['23.11.26', 'דמי כרטיס /הנפקה', 109.98, '₪', 0, '₪', '#2', 'הנחה'], ['', 'סה"כ לחיוב החודש בכרטיס בש"ח', '', '', 2428.31, '₪']] }]
const ax = F.parseAmex(amexSheets, '9555_12_2026.xlsx')
check('Amex: charge date from the file name + "לחיוב ב-10.12"; total row ignored', [ax.status, ax.movements.length, ax.movements[0].charge_date, ax.movements[0].account_ref], ['ok', 2, '2026-12-10', '9555'])
check('Amex: £ purchase charged in ₪', (({ amount_agorot, original_amount_agorot, original_currency }) => [amount_agorot, original_amount_agorot, original_currency])(ax.movements[0]), [242831, 55590, 'GBP'])
check('Amex: a file with only "שטרם נקלטו" rows imports nothing', F.parseAmex([{ name: 'פירוט עסקאות', rows: [['עסקאות שטרם נקלטו'], ['תאריך רכישה', 'שם בית עסק', 'סכום עסקה', 'מטבע עסקה'], ['11.12.26', 'x', 795, '₪']] }], '9555_01_2027.xlsx').movements.length, 0)

// ── file routing ──
check('fileKind', ['FINANCE/דפי חשבון/AccountActivity (8).xls', 'כרטיסי אשראי 2026/MAX/transaction-details_export_1.xlsx', 'כרטיסי אשראי 2026/כאל/פירוט חיובים לכרטיס ויזה 9222 - 12.12.26 (3).xlsx', 'כרטיסי אשראי 2026/כאל/דף פירוט דיגיטלי כאל 01-26.pdf', 'כרטיסי אשראי 2026/אמריקאן/9555_12_2026.xlsx', 'כרטיסי אשראי 2026/MAX/statement.pdf'].map(F.fileKind), ['bank', 'max', 'cal', 'ignore', 'amex', 'ignore'])

// ── categorisation ──
const rules = [{ pattern: 'ביטוח לאומי', match_field: 'description', source: null, from_date: null, category_id: 'TAX', priority: 30 }, { pattern: 'חנייה', match_field: 'description', source: null, from_date: null, category_id: 'TRAVEL', priority: 40 },
  { pattern: 'עיריית', match_field: 'description', source: null, from_date: null, category_id: 'TAX', priority: 20 }, { pattern: 'מסעדות', match_field: 'provider_category', source: null, from_date: null, category_id: 'FOOD', priority: 5 },
  { pattern: 'הלוואה', match_field: 'description', source: 'bank', from_date: '2027-01-01', category_id: 'LOAN', priority: 30 }, { pattern: 'שניצל', match_field: 'merchant', source: null, from_date: null, category_id: 'PRIVATE', priority: 100 }]
const mm = (o) => ({ kind: 'spend', description: o.d, merchant_norm: F.normalizeMerchant(o.d), provider_category: o.p ?? null, source: o.s ?? 'max', txn_date: o.t ?? '2026-12-01' })
check('categorize: specific beats generic (עיריית … חנייה → travel), provider fallback, merchant rule wins, unknown → לא משויך',
  [mm({ d: 'עיריית תל אביב חנייה' }), mm({ d: 'עיריית תל אביב-ארנונה' }), mm({ d: 'מקום כלשהו', p: 'מסעדות, קפה וברים' }), mm({ d: 'שניצל', p: 'מסעדות' }), mm({ d: 'חנות' })].map((m) => F.categorize(m, rules, 'U')), ['TRAVEL', 'TAX', 'FOOD', 'PRIVATE', 'U'])
check('categorize: source + from_date rules (bank loan only from 2027)', [F.categorize(mm({ d: 'הלוואה 5', s: 'bank', t: '2026-12-20' }), rules, 'U'), F.categorize(mm({ d: 'הלוואה 5', s: 'bank', t: '2027-01-20' }), rules, 'U'), F.categorize(mm({ d: 'הלוואה 5', s: 'max', t: '2027-01-20' }), rules, 'U')], ['U', 'LOAN', 'U'])
check('categorize: card settlements / income / balance rows get no category', ['card_settlement', 'income', 'balance_row'].map((kind) => F.categorize({ ...mm({ d: 'ביטוח לאומי' }), kind }, rules, 'U')), [null, null, null])
check('agorotToDecimal', [F.agorotToDecimal(123456), F.agorotToDecimal(-50), F.agorotToDecimal(0)], ['1234.56', '-0.50', '0.00'])
check('toAgorot: strings, trailing minus, numbers', [F.toAgorot(' -87,269.62'), F.toAgorot('100-'), F.toAgorot(19.9), F.toAgorot('abc')], [-8726962, -10000, 1990, null])

// ── Repair 71: row details + the private account's credit fingerprints ──
check('R71 bank: אסמכתא + balance after + value date (when present)', [b.movements[3].reference, b.movements[3].balance_after_agorot, b.movements[0].reference, b.movements[0].balance_after_agorot, b.movements[0].value_date], ['3', -10000, '1', null, null])
check('R71 bank: details never change the dedupe key', b.movements[0].dedupe_key, 'bank|mizrahi-business|2026-12-01|2026-12-01|הרשאה מקס איט פיננס(י)|100000|1')
const OPTS71 = { ...OPTS, privateAccountSuffix: '390' }
const pv = F.parseBankHtml(bankHtml('999-000390'), OPTS71)
check('R71 private (HTML): status private, NO movements, NO balance, credits only', [pv.status, pv.movements.length, pv.balance ?? null, pv.privateCredits], ['private', 0, null,
  [{ txn_date: '2026-12-02', amount_agorot: 590000, reference: '3' }, { txn_date: '2026-12-04', amount_agorot: 900099, reference: '5' }]])
check('R71 private: fingerprints carry no description', Object.keys(pv.privateCredits[0]).sort(), ['amount_agorot', 'reference', 'txn_date'])
check('R71 private: without privateAccountSuffix → skipped whole (as before)', [F.parseBankHtml(bankHtml('999-000390'), OPTS).privateCredits ?? null], [null])
check('R71 unknown account (neither suffix) → private, nothing kept', (({ status, privateCredits }) => [status, privateCredits ?? null])(F.parseBankHtml(bankHtml('999-000111'), OPTS71)), ['private', null])
check('R71 business file with privateAccountSuffix set → unchanged', F.parseBankHtml(bankHtml('999-000769'), OPTS71).movements.length, 7)
// the private statement as a REAL .xlsx (serial dates, numbers) — same parser
const xs = (acct) => [{ name: 'Sheet 1', rows: [['יתרה ותנועות בחשבון'], [''], ['מספר חשבון:', `${acct} ישראל ישראלי`], [''], ['יתרה בחשבון:', -1234.56, 'לתאריך -', 46368.6], ['מסגרת אשראי:', 1000], [''], ['תנועות אחרונות'], [''],
  ['תאריך', 'תאריך ערך', 'סוג תנועה', 'זכות', 'חובה', 'יתרה בש"ח', 'אסמכתא'], [46023, '', 'יומן זכות', 7000, '', -500.25, '99824'], [46023, '', 'ריבית עו"ש', '', 481.47, '', '777'], [46024, '', 'זיכוי כלשהו', 50, '', '', ''],
  [''], ['תנועות היום'], [46368, '', 'יומן זכות', 100, '', '', '1']] }]
const px = F.parseBankSheets(xs('999-000390'), OPTS71)
check('R71 private (.xlsx): credits only, "תנועות היום" ignored', [px.status, px.movements.length, px.privateCredits], ['private', 0, [{ txn_date: '2026-01-01', amount_agorot: 700000, reference: '99824' }, { txn_date: '2026-01-02', amount_agorot: 5000, reference: null }]])
const bx = F.parseBankSheets(xs('999-000769'), OPTS71)
check('R71 business (.xlsx): parsed like the HTML export (balance, kinds, details)', [bx.status, bx.movements.length, bx.balance, bx.movements.map((m) => [m.txn_date, m.amount_agorot, m.kind, m.reference, m.balance_after_agorot])],
  ['ok', 3, { as_of: '2026-12-12', amount_agorot: -123456 }, [['2026-01-01', -700000, 'income', '99824', -50025], ['2026-01-01', 48147, 'spend', '777', null], ['2026-01-02', -5000, 'income', null, null]]])
const sheetsOfFake = () => xs('999-000769')
check('R71 parseBankBytes: "PK" → xlsx path, else HTML', [F.parseBankBytes(new Uint8Array([0x50, 0x4b, 3, 4]), OPTS71, sheetsOfFake).movements.length, F.parseBankBytes(new TextEncoder().encode(bankHtml('999-000769')), OPTS71, sheetsOfFake).movements.length], [3, 7])
check('R71 fileKind: AccountActivity (9).xlsx is a bank file', F.fileKind('FINANCE/דפי חשבון/AccountActivity (9).xlsx'), 'bank')
const imp71 = F.buildImport([{ path: 'a', parsed: pv }, { path: 'b', parsed: F.parseBankHtml(bankHtml('999-000390'), OPTS71) }, { path: 'c', parsed: b }], [], 'U')
check('R71 buildImport: fingerprints deduped across files, never movements', [imp71.fingerprints.map((f) => [f.txn_date, f.amount, f.reference]), imp71.rows.length], [[['2026-12-02', '5900.00', '3'], ['2026-12-04', '9000.99', '5']], 7])
check('R71 buildImport: balance_after as a decimal string, private balance never used', [imp71.rows.find((r) => r.reference === '3').balance_after, imp71.balance], ['-100.00', { as_of: '2026-12-12', amount_agorot: -123456 }])
const MH71 = [...MH, 'תיוגים', 'מועדון הנחות', 'מפתח דיסקונט', 'אופן ביצוע ההעסקה', 'שער המרה ממטבע מקור/התחשבנות לש"ח']
const mx71 = F.parseMax([{ name: 'עסקאות במועד החיוב', rows: [['x'], ['x'], ['x'], MH71, ['23-10-2026', 'העברה ב BIT בנה"פ', 'העברת כספים', '9111', 'רגילה', 260, '₪', 260, '₪', '15-11-2026', 'למי: ישראל ישראלי', '', '', '', 'תשלום בנייד', ''],
  ['20-10-2026', 'MICROSOFT', 'חשמל ומחשבים', '9111', 'חיוב חודשי', 168.01, '₪', 52.52, '$', '15-11-2026', '', '', '', '', 'אינטרנט', ' 3.1060']] }], OPTS)
check('R71 MAX: type · note · method · rate', mx71.movements.map((m) => [m.txn_type, m.provider_note, m.pay_method, m.fx_rate]), [['רגילה', 'למי: ישראל ישראלי', 'תשלום בנייד', null], ['חיוב חודשי', null, 'אינטרנט', '3.1060']])
check('R71 MAX: an older export without the optional columns still parses', F.parseMax(maxSheets, OPTS).movements[0].provider_note, null)
check('R71 Cal: סוג עסקה + הערות', [cal.movements[0].txn_type, cal.movements[1].provider_note], ['רגילה', 'עסקה בחיוב מיידי'])
check('R71 Amex: מס\' שובר = reference, פירוט נוסף = note', [ax.movements[0].reference, ax.movements[0].provider_note], ['#1', 'אתר חו"ל'])

console.log(`\n${passes} passed, ${fails} failed`)
if (fails) process.exit(1)
