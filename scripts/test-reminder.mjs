#!/usr/bin/env node
// Repair 50 — unit tests of the payment-reminder rules (src/lib/reminderEmail.ts, as copied into the edge function).
//   npm run sync:edge && npm run test:reminder      (reads SUPABASE_ACCESS_TOKEN from .env.local for the SQL parity check)
// Covers: eligibility (due + 3 working days, incl. a holiday and a Friday/Saturday case), not-eligible cases, the level default,
// the fixed texts, and bhr_add_business_days (SQL) == TS on every test date.
import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const rel = (p) => resolve(root, p).split(String.fromCharCode(92)).join('/')
writeFileSync(`${tmp}/r50-unit-entry.ts`, [
  `export * from '${rel('supabase/functions/send-payment-reminder/lib/reminderEmail.ts')}'`,
  `export { addBusinessDays } from '${rel('supabase/functions/send-payment-reminder/lib/ilCalendar.ts')}'`,
].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r50-unit-entry.ts" --format esm --platform node -o "${tmp}/r50-unit.bundle.mjs"`, { stdio: 'pipe', cwd: root })
const R = await import(pathToFileURL(`${tmp}/r50-unit.bundle.mjs`).href + '?t=' + Date.now())

let fails = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) fails++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got=${JSON.stringify(got)}\n     want=${JSON.stringify(want)}`}`)
}
const truthy = (name, v) => check(name, !!v, true)

const ev = (o = {}) => ({ status: 'billed', invoice_number: '86001', invoice_date: '2026-11-01', due_date: '2026-12-03', payment_date: null, receipt_number: null, ...o })

// ── eligibility date ──
// 2026-12-03 is a Thursday: Sun 12-06 (1), Mon 12-07 (2), Tue 12-08 (3).
check('due Thursday 2026-12-03 → eligible from Tuesday 2026-12-08', R.reminderEligibleFrom('2026-12-03'), '2026-12-08')
check('Mon 12-07: not yet eligible', R.isReminderEligible(ev(), '2026-12-07'), false)
check('Tue 12-08: eligible', R.isReminderEligible(ev(), '2026-12-08'), true)
check('Wed 12-09: still eligible', R.isReminderEligible(ev(), '2026-12-09'), true)
check('possible-from shown while inside the window (Mon 12-07)', R.reminderPossibleFrom(ev(), '2026-12-07'), '2026-12-08')
check('possible-from is null once eligible', R.reminderPossibleFrom(ev(), '2026-12-08'), null)
check('due Friday 2026-12-04 → Sun, Mon, Tue = 12-08', R.reminderEligibleFrom('2026-12-04'), '2026-12-08')
check('due Sunday 2026-12-06 → Mon, Tue, Wed = 12-09', R.reminderEligibleFrom('2026-12-06'), '2026-12-09')
// Holiday cases (il_non_working_days): Rosh Hashana Sat 09-12 + Sun 09-13 (2026), Yom Kippur Mon 09-21 (2026)
check('HOLIDAY Rosh Hashana: due Thu 2026-09-10 → Mon 09-14 (1), Tue 09-15 (2), Wed 09-16 (3)', R.reminderEligibleFrom('2026-09-10'), '2026-09-16')
check('HOLIDAY Yom Kippur: due Thu 2026-09-17 → Sun 20 (1), [Mon 21 off], Tue 22 (2), Wed 23 (3)', R.reminderEligibleFrom('2026-09-17'), '2026-09-23')
check('HOLIDAY: eligible on 09-16 but not on 09-15 (due 09-10)', [R.isReminderEligible(ev({ due_date: '2026-09-10' }), '2026-09-15'), R.isReminderEligible(ev({ due_date: '2026-09-10' }), '2026-09-16')], [false, true])
check('HOLIDAY Pesach 2027: due Wed 2027-04-21 → Thu 04-22 off, Sun 25 (1), Mon 26 (2), Tue 27 (3)', R.reminderEligibleFrom('2027-04-21'), '2027-04-27')

// ── not eligible ──
const T = '2026-12-20'
check('paid (status) → no', R.isReminderEligible(ev({ status: 'paid' }), T), false)
check('payment_date set → no', R.isReminderEligible(ev({ payment_date: '2026-12-10' }), T), false)
check('receipt number → no', R.isReminderEligible(ev({ receipt_number: '123' }), T), false)
check('cancelled → no', R.isReminderEligible(ev({ status: 'cancelled' }), T), false)
check('no invoice number → no', R.isReminderEligible(ev({ invoice_number: null }), T), false)
check('blank invoice number → no', R.isReminderEligible(ev({ invoice_number: '  ' }), T), false)
check('no invoice_date → no', R.isReminderEligible(ev({ invoice_date: null }), T), false)
check('no due_date → no', R.isReminderEligible(ev({ due_date: null }), T), false)
check('not late yet (due today) → no', R.isReminderEligible(ev({ due_date: T }), T), false)
check('pending / to_bill → no', [R.isReminderEligible(ev({ status: 'pending' }), T), R.isReminderEligible(ev({ status: 'to_bill' }), T)], [false, false])
check('possible-from null for a paid invoice', R.reminderPossibleFrom(ev({ status: 'paid' }), '2026-12-07'), null)

// ── level ──
check('level 1 when no included invoice had a reminder', R.defaultReminderLevel([0, 0]), 1)
check('level 2 when at least one included invoice had one', R.defaultReminderLevel([0, 2]), 2)
check('level 1 for an empty selection', R.defaultReminderLevel([]), 1)

// ── texts ──
const inv = (n, over = {}) => ({ id: 'e' + n, invoice_number: String(n), invoice_date: '2026-11-01', due_date: '2026-12-03', amount: 3000, hasPdf: true, ...over })
check('subject, one invoice', R.reminderSubject(['86001']), 'BANANI HR | תזכורת: חשבון עסקה 86001')
check('subject, several', R.reminderSubject(['86001', '86002']), 'BANANI HR | תזכורת: חשבונות עסקה 86001, 86002')
check('attachment name', R.reminderAttachmentName('86001'), 'חשבון עסקה 86001 - BANANI HR.pdf')
check('amount text = ₪X + מע"מ', R.reminderAmountText(3000), '₪3,000 + מע"מ')
check('amount text keeps agorot', R.reminderAmountText('12345.5'), '₪12,345.50 + מע"מ')
check('no-PDF note', R.noPdfNote('86002'), 'לחשבון 86002 אין קובץ שמור — יישלח ללא צירוף')
check('orderInvoices: oldest due first, then number', R.orderInvoices([inv(9, { due_date: '2026-12-09' }), inv(3), inv(10)]).map((i) => i.invoice_number), ['3', '10', '9'])

const SIG = 'תודה,\nאורן בנני\nBANANI HR | 052-2331135 | oren@banani-hr.com'
const L1_ONE = `שלום,\n\nרציתי לוודא שחשבון עסקה 86001 מתאריך 01/11/2026, על סך ₪3,000 + מע"מ, הגיע אליכם. לפי תנאי התשלום, מועד התשלום היה 03/12/2026.\n\nהחשבון מצורף שוב לנוחיותכם. אם התשלום כבר יצא, אשמח לעדכון.\n\n${SIG}`
check('level 1, one invoice — exact text', R.buildReminderBody(1, [inv(86001)]), L1_ONE)
const L1_MANY = `שלום,\n\nרציתי לוודא שחשבונות העסקה הבאים הגיעו אליכם, ומועד התשלום שלהם כבר עבר:\n\nחשבון עסקה 86001 מתאריך 01/11/2026 · ₪3,000 + מע"מ · מועד תשלום 03/12/2026\nחשבון עסקה 86002 מתאריך 02/11/2026 · ₪1,500.50 + מע"מ · מועד תשלום 04/12/2026\n\nהחשבונות מצורפים שוב לנוחיותכם. אם התשלום כבר יצא, אשמח לעדכון.\n\n${SIG}`
check('level 1, several — exact text', R.buildReminderBody(1, [inv(86002, { invoice_date: '2026-11-02', due_date: '2026-12-04', amount: 1500.5 }), inv(86001)]), L1_MANY)
const L2_ONE = `שלום,\n\nחשבון עסקה 86001 על סך ₪3,000 + מע"מ היה אמור להיות משולם ב-03/12/2026, ועד היום התשלום לא התקבל.\n\nאשמח לדעת מתי התשלום צפוי לצאת. אם משהו מעכב אותו, שאלה על החשבון או פרט שחסר אצלכם, אני זמין לסגור את זה מהר.\n\nהחשבון מצורף שוב.\n\n${SIG}`
check('level 2, one invoice — exact text', R.buildReminderBody(2, [inv(86001)]), L2_ONE)
const L2_MANY = `שלום,\n\nהחשבונות הבאים היו אמורים להיות משולמים, ועד היום התשלום לא התקבל:\n\nחשבון עסקה 86001 מתאריך 01/11/2026 · ₪3,000 + מע"מ · מועד תשלום 03/12/2026\nחשבון עסקה 86002 מתאריך 02/11/2026 · ₪1,500.50 + מע"מ · מועד תשלום 04/12/2026\n\nאשמח לדעת מתי התשלום צפוי לצאת. אם משהו מעכב אותו, שאלה על החשבון או פרט שחסר אצלכם, אני זמין לסגור את זה מהר.\n\nהחשבונות מצורפים שוב.\n\n${SIG}`
check('level 2, several — exact text', R.buildReminderBody(2, [inv(86001), inv(86002, { invoice_date: '2026-11-02', due_date: '2026-12-04', amount: 1500.5 })]), L2_MANY)
// attachments missing
const L1_NOPDF = R.buildReminderBody(1, [inv(86001, { hasPdf: false })])
check('level 1, one invoice WITHOUT a PDF — "מצורף שוב" dropped, the rest kept', [L1_NOPDF.includes('מצורף'), L1_NOPDF.includes('אם התשלום כבר יצא, אשמח לעדכון.')], [false, true])
const L2_NOPDF = R.buildReminderBody(2, [inv(86001, { hasPdf: false }), inv(86002, { hasPdf: false })])
check('level 2, no PDF at all — attachment sentence dropped entirely', L2_NOPDF.includes('מצורפ'), false)
const MIXED = R.buildReminderBody(1, [inv(86001), inv(86002, { hasPdf: false })])
check('mixed: only the invoice with a PDF is called attached', [MIXED.includes('החשבון 86001 מצורף שוב לנוחיותכם.'), MIXED.includes('החשבונות מצורפים')], [true, false])
// content rules
const ALL = [L1_ONE, L1_MANY, L2_ONE, L2_MANY, L1_NOPDF, L2_NOPDF, MIXED].join('\n')
check('no "מקדמה" in any text', ALL.includes('מקדמה'), false)
check('no warranty mention', /אחריות|התחייבות/.test(ALL), false)
check('no upsell wording', /משרות נוספות|הדרכות|הצעה/.test(ALL), false)
check('no emoji', /\p{Extended_Pictographic}/u.test(ALL), false)
check('no U+FFFD', ALL.includes('\uFFFD'), false)
check('bodies built by the function equal the fixed texts above (signature = billingEmail SIGNATURE)', R.buildReminderBody(1, [inv(86001)]).endsWith(SIG), true)

// ── SQL parity: bhr_add_business_days == TS on every test date ──
const env = Object.fromEntries(readFileSync(resolve(root, '.env.local'), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]))
const dates = ['2026-12-03', '2026-12-04', '2026-12-06', '2026-09-10', '2026-09-17', '2027-04-21', '2026-04-01', '2026-10-24', '2027-10-08', '2026-12-31']
const q = `select d::text as d, bhr_add_business_days(d, 3)::text as s from (values ${dates.map((d) => `('${d}'::date)`).join(',')}) v(d)`
const res = await fetch('https://api.supabase.com/v1/projects/szunbwkmldepkwpxojma/database/query', {
  method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ query: q }),
})
const rows = await res.json()
check('SQL bhr_add_business_days(d, 3) == TS reminderEligibleFrom(d) on all ' + dates.length + ' dates', rows.filter((r) => r.s !== R.reminderEligibleFrom(r.d)), [])

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exitCode = fails ? 1 : 0
