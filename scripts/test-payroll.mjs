#!/usr/bin/env node
// Repair 80 — unit tests of the payroll import: the operator-list text runs (pdfItems.pdfRuns, mirrored runs), the
// payslip parser (payslip.ts) on a SYNTHETIC page in the real מיכפל layout (RTL, deductions column on the left, a
// "שווי למס" total next to the gross, the employer block), the pension-report parser, employee matching (+ Oren is never
// payroll), the handler (pnl-sync/payroll.ts) against an in-memory DB: replacement by a newer payslip, identical copies,
// an older copy read later, mismatch kept, privacy (no ID / bank / address stored), batching; the P&L (payslip months
// replace the estimate) and the cash flow (net on the salary day, final payslip ends the row, bonus inside the net).
// `npm run test:payroll`. Synthetic data only — no real names, amounts or numbers.
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'rolldown'
import { loadLibs } from './r78/bundle.mjs'

const L = await loadLibs(['pdfItems', 'payslip', 'pnl', 'cashflow', 'payroll'])
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const hOut = `${tmp}/r80-payroll-handler.bundle.mjs`
await build({ input: resolve(root, 'supabase/functions/pnl-sync/payroll.ts'), output: { file: hOut, format: 'esm' }, platform: 'node', logLevel: 'silent' })
const H = await import(pathToFileURL(hOut).href + '?t=' + Date.now())
unlinkSync(hOut)

let pass = 0, fail = 0
const check = (name, ok, extra = '') => { if (ok) pass++; else { fail++; console.log('FAIL', name, extra) } }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ── pdfRuns: a fake pdfjs operator list (mirrored runs, CTM, text line matrix) ──
const OPS = { save: 1, restore: 2, transform: 3, beginText: 4, setFont: 5, moveText: 6, showText: 7, paintFormXObjectBegin: 8, paintFormXObjectEnd: 9, setTextMatrix: 10, setLeadingMoveText: 11, showSpacedText: 12 }
const g = (s) => [...s].map((c) => ({ unicode: c }))
const fakePdfjs = (pages) => ({
  OPS, getDocument: () => ({ promise: Promise.resolve({ numPages: pages.length, getPage: async (n) => ({ getOperatorList: async () => pages[n - 1] }), destroy: async () => {} }) }),
})
{
  const ol = { fnArray: [OPS.save, OPS.transform, OPS.beginText, OPS.setFont, OPS.moveText, OPS.showText, OPS.moveText, OPS.showText, OPS.restore], argsArray: [[], [0.05, 0, 0, -0.05, 0, 842], [], ['f', -200], [1000, 2000], [g('הסנכה סמ')], [-900, 0], [g('148.51')], []] }
  const runs = await L.pdfRuns(fakePdfjs([ol]), new Uint8Array([1]))
  check('pdfRuns: one item per showText', runs.length === 2)
  check('pdfRuns: Hebrew un-mirrored', runs[0].str === 'מס הכנסה', runs[0].str)
  check('pdfRuns: number kept whole', runs[1].str === '148.51', runs[1].str)
  check('pdfRuns: CTM + line matrix', Math.abs(runs[0].x - 50) < 1e-6 && Math.abs(runs[0].y - 742) < 1e-6 && Math.abs(runs[1].x - 5) < 1e-6, JSON.stringify(runs))
  check('mirroredToLogical: words + letters', L.mirroredToLogical('11/2026 שדוחל רכש שולת') === 'תלוש שכר לחודש 11/2026')
  check('mirroredToLogical: dotted word', L.mirroredToLogical('ימואל.ב') === 'ב.לאומי')
}

// ── a synthetic payslip page in the מיכפל layout (runs already logical) ──
const ID = '000000018', BANK = '987654321', ADDR = 'רחוב הבדיקה 7'
function slipPage(page, o) {
  const it = []
  const t = (str, x, y) => it.push({ str, x, y, w: 0, h: 10, page })
  t('חברה', 547, 770); t(': 216 - עסק לדוגמה', 483, 770); t('תיק ניכויים: 999999999', 252, 770); t(`תלוש שכר לחודש ${o.month}`, 73, 770)
  t('מספר זהות: ' + ID, 205, 703); t(`מספר העובד: ${o.no}`, 31, 703)
  t('לכבוד', 542, 687); t(o.name, 500, 669); t(ADDR, 507, 658); t('בנק: 00/000', 246, 624); t('חשבון: ' + BANK, 111, 624)
  t('תאור התשלום', 491, 580); t('שווי למס', 247, 580); t('התשלום', 186, 580); t('נכויי חובה', 107, 580); t('הניכוי', 45, 580)
  t('001', 551, 563); t('משכורת', 521, 563); t(o.gross, 200, 563); t('מס הכנסה', 112, 563); t(o.ded, 50, 563)
  if (o.gift) { t('022', 551, 552); t('שווי מתנות', 511, 552); t(o.gift, 324, 552); t(o.gift, 267, 552) }
  if (o.vacation) { t('031', 551, 541); t('פדיון חופש', 512, 541); t('0.00', 200, 541) }
  t('סה"כ תשלומים', 509, 356); if (o.gift) t(o.gift, 265, 356); t(o.grossTotal ?? o.gross, 197, 356); t('ניכויי חובה', 107, 356); t(o.ded, 44, 356)
  t('שכר נטו', 117, 302); t(o.net, 44, 302)
  t('גמל מעסיק', 442, 231); t(o.gemel, 391, 231); t('מנורה מבטחים', 330, 231); t('2100.00', 292, 231)
  t('לפיצ. לא חויב מס', 425, 220); t(o.sev, 395, 220)
  t('ב.לאומי מעסיק', 431, 209); t(o.bl, 395, 209)
  if (o.study) { t('השתלמות מעסיק', 431, 198); t(o.study, 395, 198) }
  t('נכויי רשות', 108, 149)
  t('לתשלום', 120, 98); t(o.pay ?? o.net, 45, 98)
  return it
}
const A = { month: '03/2031', no: '0007', name: 'בדיקה טסטית', gross: '8000.00', ded: '1000.50', net: '6999.50', gemel: '1000.00', sev: '600.00', bl: '400.25' }
{
  const items = slipPage(1, A)
  check('classify payslip', L.classifyPayrollPdf(items) === 'payslip')
  const [p] = L.parsePayslips(items)
  check('payslip ok', p.ok, p.error)
  check('payslip month', p.month === '2031-03-01')
  check('payslip name + number', p.employeeName === 'בדיקה טסטית' && p.employeeNo === '0007', `${p.employeeName}|${p.employeeNo}`)
  check('payslip gross / deductions / net (agorot)', p.gross === 800000 && p.deductions === 100050 && p.net === 699950, JSON.stringify(p))
  check('payslip employer: ב"ל, pension = gemel − severance, severance', p.employerBl === 40025 && p.employerPension === 40000 && p.employerSeverance === 60000)
  check('payslip not final', p.finalPayslip === false)
  check('parsed result carries no ID / bank / address', !JSON.stringify(p).includes(ID) && !JSON.stringify(p).includes(BANK) && !JSON.stringify(p).includes('הבדיקה'))
  // gift: the "שווי למס" total sits left of the label too — the gross is the "התשלום" column
  const [q] = L.parsePayslips(slipPage(1, { ...A, gift: '400.00' }))
  check('gross from the התשלום column (gift total ignored)', q.ok && q.gross === 800000, `${q.gross} ${q.error}`)
  // study fund + final
  const [r] = L.parsePayslips(slipPage(1, { ...A, study: '250.00', vacation: true }))
  check('study fund employer', r.employerStudyFund === 25000)
  check('final payslip (פדיון חופש)', r.finalPayslip === true)
  // mismatch
  const [m] = L.parsePayslips(slipPage(1, { ...A, net: '7999.50' }))
  check('mismatch → not ok + Hebrew reason', !m.ok && /לא נקלט — סכומים לא תואמים/.test(m.error ?? ''), m.error)
  // two pages = two employees
  const two = [...slipPage(1, A), ...slipPage(2, { ...A, no: '0008', name: 'שנייה לדוגמה', gross: '5000.00', ded: '500.00', net: '4500.00' })]
  const ps = L.parsePayslips(two)
  check('"לעובדים מרשימה": one result per page', ps.length === 2 && ps[1].employeeName === 'שנייה לדוגמה' && ps[1].gross === 500000)
  check('amountAg', L.amountAg('1,038.51') === 103851 && L.amountAg('.00') === 0 && L.amountAg('abc') === null && L.amountAg('12') === 1200)
  check('other pdf', L.classifyPayrollPdf([{ str: 'טופס 101', x: 1, y: 1, w: 0, h: 1, page: 1 }]) === 'other')
}

// ── pension report ──
function pensionPage(page, fund, rows) {
  const it = []
  const t = (str, x, y) => it.push({ str, x, y, w: 0, h: 10, page })
  t('חברה 216 עסק לדוגמה', 718, 561); t('דוח לקופות גמל', 385, 561); t('חודש משכורת 03/2031', 44, 544)
  t('מספר', 736, 517); t('הקופה:', 697, 517); t('008', 674, 517); t('-', 667, 517); for (const [i, w] of fund.split(' ').entries()) t(w, 647 - i * 33, 517); t('ח.פ.:', 573, 517); t('#', 510, 517)
  t('עובד', 521, 487); t('מעסיק', 296, 487)
  for (const [w, x] of [['מספר ושם העובד', 731], ['שכר', 677], ['תגמולים', 587], ['א.כ.ע', 539], ['שונות', 472], ['תגמולים', 397], ['פיצויים', 342], ['א.כ.ע', 286], ['שונות', 219], ["סה''כ", 158], ['מספר חבר', 43]]) t(w, x, 472)
  let y = 444
  for (const r of rows) { t(r.no, 789, y); t(r.name, 711, y); t(r.salary, 659, y); t(r.emp, 602, y); t(r.er, 412, y); t(r.sev, 344, y); t(r.total, 154, y); t(ID, 735, y - 10); y -= 23 }
  t('0001 סך הכל:', 744, y)
  return it
}
{
  const items = pensionPage(1, 'קרן לדוגמה', [{ no: '0007', name: 'בדיקה טסטית', salary: '7,000.00', emp: '420.00', er: '455.00', sev: '583.10', total: '1,458.10' }])
  check('classify pension', L.classifyPayrollPdf(items) === 'pension')
  const r = L.parsePensionReport(items)
  check('pension ok', r.ok && r.month === '2031-03-01', r.error)
  const l = r.lines[0]
  check('pension line', l && l.fund === 'קרן לדוגמה' && l.employeeNo === '0007' && l.salary === 700000 && l.employee === 42000 && l.employer === 45500 && l.severance === 58310 && l.total === 145810, JSON.stringify(l))
  const bad = L.parsePensionReport(pensionPage(1, 'קרן', [{ no: '0007', name: 'בדיקה טסטית', salary: '7,000.00', emp: '420.00', er: '455.00', sev: '583.10', total: '1,999.00' }]))
  check('pension total mismatch → not ok', !bad.ok && /לא נקלט/.test(bad.error ?? ''))
}

// ── employees ──
{
  const people = [{ id: 'p1', full_name: 'טסטית בדיקה' }, { id: 'p2', full_name: 'אורן בנני' }, { id: 'p3', full_name: 'שנייה' }]
  check('match: same words, any order', L.matchEmployee('בדיקה טסטית', people)?.id === 'p1')
  check('match: console name ⊂ printed name (extra surname)', L.matchEmployee('משפחה שנייה', people)?.id === 'p3')
  check('no match → null (לא משויך)', L.matchEmployee('אחר לגמרי', people) === null)
  check('employeeKey', L.employeeKey('x y', { id: 'p1' }) === 'p:p1' && L.employeeKey('בדיקה אחת', null) === 'n:' + ['בדיקה', 'אחת'].sort().join(' '))
  check('Oren is never payroll', L.isOwner('בנני אורן') && !L.isOwner('בדיקה טסטית'))
}

// ── the handler against an in-memory DB ──
function fakeDb(seed = {}) {
  const tables = { pnl_syncs: [], payroll_sources: [], payroll_months: [], payroll_pension: [], profiles: [], ...seed }
  let n = 0
  const from = (t) => {
    const st = { t, filters: [], op: 'select', payload: null, single: false, sel: false }
    const rows = () => tables[t].filter((r) => st.filters.every((f) => f(r)))
    const exec = () => {
      if (st.op === 'insert') {
        const arr = (Array.isArray(st.payload) ? st.payload : [st.payload]).map((r) => ({ id: `id${++n}`, ...r }))
        tables[t].push(...arr)
        return { data: st.single ? arr[0] : arr, error: null }
      }
      if (st.op === 'update') { const rs = rows(); for (const r of rs) Object.assign(r, st.payload); return { data: rs, error: null } }
      if (st.op === 'delete') { const rs = rows(); tables[t] = tables[t].filter((r) => !rs.includes(r)); return { data: rs, error: null } }
      const rs = rows()
      return { data: st.single ? rs[0] ?? null : rs, error: null }
    }
    const q = {
      select() { st.sel = true; return q }, insert(p) { st.op = 'insert'; st.payload = p; return q }, update(p) { st.op = 'update'; st.payload = p; return q }, delete() { st.op = 'delete'; return q },
      eq(k, v) { st.filters.push((r) => r[k] === v); return q }, gt(k, v) { st.filters.push((r) => r[k] > v); return q }, gte(k, v) { st.filters.push((r) => r[k] >= v); return q },
      single() { st.single = true; return q }, then(res, rej) { try { res(exec()) } catch (e) { rej(e) } },
    }
    return q
  }
  return { tables, admin: { from } }
}
const pdfOf = (items) => ({ items })
function deps(db, mails, extra = {}) {
  const store = new Map()
  for (const m of mails) for (const a of m.atts) store.set(`${m.id}|${a.id}`, a.pdf)
  let downloads = 0
  return {
    d: {
      admin: db.admin, token: async () => ({ token: 't' }),
      searchAll: async () => mails.map((m) => ({ id: m.id, subject: m.subject, fromAddress: 'idit@idit-cpa.com', receivedAt: m.at, hasAttachments: true })),
      attachments: async (_t, id) => mails.find((m) => m.id === id).atts.map((a) => ({ id: a.id, name: a.name, contentType: 'application/pdf', size: 1000 })),
      download: async (_t, mid, aid) => { downloads++; const b = new Uint8Array([37, 80, 68, 70, 45, 0]); b.key = `${mid}|${aid}`; return b },
      pdfRuns: async (b) => store.get(b.key).items,
      isIditPnlName: (n) => /רווח/.test(n), senders: ['idit@idit-cpa.com'], now: () => new Date('2031-04-10T08:00:00Z'), userId: 'u', trigger: 'manual', ...extra,
    },
    downloads: () => downloads,
  }
}
{
  const db = fakeDb({ profiles: [{ id: 'p1', full_name: 'טסטית בדיקה', status: 'active' }] })
  const v1 = slipPage(1, A)
  const v2 = slipPage(1, { ...A, gross: '8100.00', ded: '1000.50', net: '7099.50' })
  const mails = [
    { id: 'm1', subject: 'תלושים 3.31', at: '2031-04-08T08:00:00Z', atts: [{ id: 'a1', name: 'T1.pdf', pdf: pdfOf(v1) }, { id: 'a9', name: 'דוח רווח והפסד.pdf', pdf: pdfOf(v1) }] },
    { id: 'm2', subject: 'תלוש בדיקה', at: '2031-04-08T09:00:00Z', atts: [{ id: 'a2', name: 'T2.pdf', pdf: pdfOf(v1) }] }, // the same slip again
    { id: 'm3', subject: 'תלוש מתוקן', at: '2031-04-09T09:00:00Z', atts: [{ id: 'a3', name: 'T3.pdf', pdf: pdfOf(v2) }] },
    { id: 'm4', subject: 'פנסיה 3.31', at: '2031-04-08T10:00:00Z', atts: [{ id: 'a4', name: 'T4.pdf', pdf: pdfOf(pensionPage(1, 'קרן לדוגמה', [{ no: '0007', name: 'בדיקה טסטית', salary: '7,000.00', emp: '420.00', er: '455.00', sev: '583.10', total: '1,458.10' }])) }] },
    { id: 'm5', subject: 'טופסי 101', at: '2031-04-08T11:00:00Z', atts: [{ id: 'a5', name: 'T5.pdf', pdf: pdfOf([{ str: 'טופס 101', x: 1, y: 1, w: 0, h: 1, page: 1 }]) }] },
    { id: 'm6', subject: 'תלוש בעלים', at: '2031-04-08T12:00:00Z', atts: [{ id: 'a6', name: 'T6.pdf', pdf: pdfOf(slipPage(1, { ...A, name: 'בנני אורן', no: '0001' })) }] },
    { id: 'm7', subject: 'תלוש שגוי', at: '2031-04-08T13:00:00Z', atts: [{ id: 'a7', name: 'T7.pdf', pdf: pdfOf(slipPage(1, { ...A, month: '04/2031', net: '1.00', pay: '1.00' })) }] },
  ]
  const x = deps(db, mails)
  const r1 = await H.loadPayslips(x.d)
  check('handler ok + batch of 6 → more', r1.json.ok && r1.json.read === 6 && r1.json.more === true, JSON.stringify(r1.json))
  const r2 = await H.loadPayslips(x.d)
  check('second call finishes', r2.json.ok && r2.json.read === 1 && r2.json.more === false, JSON.stringify(r2.json))
  check('the P&L report attachment is never read here', x.downloads() === 7)
  const cur = db.tables.payroll_months.filter((r) => r.is_current)
  check('one current payslip per employee × month', cur.filter((r) => r.work_month === '2031-03-01').length === 1)
  check('newer correction replaced the older (history kept)', cur.find((r) => r.work_month === '2031-03-01')?.gross === '8100.00' && db.tables.payroll_months.some((r) => r.gross === '8000.00' && !r.is_current && r.superseded_at))
  check('identical copy not stored twice', db.tables.payroll_months.filter((r) => r.gross === '8000.00' && r.work_month === '2031-03-01').length === 1)
  check('matched to the console person', cur[0]?.profile_id === 'p1' && cur[0]?.employee_key === 'p:p1')
  check('Oren skipped', !db.tables.payroll_months.some((r) => /אורן/.test(r.employee_name)))
  check('mismatch kept, never current', db.tables.payroll_months.some((r) => r.status === 'mismatch' && !r.is_current && /לא נקלט/.test(r.error)))
  check('pension stored', db.tables.payroll_pension.length === 1 && db.tables.payroll_pension[0].severance_amt === '583.10')
  check('other pdf → skipped source', db.tables.payroll_sources.some((s) => s.kind === 'other' && s.status === 'skipped'))
  const dump = JSON.stringify(db.tables)
  check('PRIVACY: no ID number, bank account or address stored', !dump.includes(ID) && !dump.includes(BANK) && !dump.includes('הבדיקה 7'))
  const cols = Object.keys(db.tables.payroll_months[0]).sort()
  check('PRIVACY: payroll_months columns are numbers + name only', cols.every((c) => !/id_number|zehut|bank|account|address|pdf/.test(c)), cols.join(','))
  const r3 = await H.loadPayslips(x.d)
  check('a third run reads nothing new', r3.json.read === 0 && x.downloads() === 7)
  // an OLDER version read later stays history
  const db2 = fakeDb()
  const y = deps(db2, [{ id: 'n2', subject: 'b', at: '2031-04-09T00:00:00Z', atts: [{ id: 'b2', name: 'B2.pdf', pdf: pdfOf(v2) }] }])
  await H.loadPayslips(y.d)
  const z = deps(db2, [{ id: 'n1', subject: 'a', at: '2031-04-01T00:00:00Z', atts: [{ id: 'b1', name: 'B1.pdf', pdf: pdfOf(v1) }] }])
  await H.loadPayslips(z.d)
  check('older version read later → history only', db2.tables.payroll_months.find((r) => r.is_current)?.gross === '8100.00' && db2.tables.payroll_months.length === 2)
  // a mail token error
  const e = deps(fakeDb(), [], { token: async () => ({ error: { code: 'reconnect', error: 'החיבור לאאוטלוק פג — יש לחבר מחדש' } }) })
  const re = await H.loadPayslips(e.d)
  check('token error → Hebrew error', !re.json.ok && re.json.code === 'reconnect')
}

// ── P&L: payslip months replace the bank estimate ──
{
  const mv = (id, date, cat, amount) => ({ id, source: 'bank', kind: 'spend', category: cat, txn_date: date, charge_date: date, description: 'משכורת', merchant_norm: 'x', amount })
  const base = { year: 2031, income: [], expenses: [], map: new Map(), iditAccounts: [] }
  const movements = [mv('b1', '2031-02-09', 'שכר', 500000), mv('b2', '2031-03-09', 'שכר', 600000), mv('b3', '2031-04-09', 'שכר', 700000)]
  const est = L.buildConsolePnl({ ...base, movements })
  const salEst = est.sections.flatMap((s) => s.accounts).find((a) => a.account === 'שכר עבודה')
  check('no payslips → estimate as before', salEst.estimated && salEst.months[0] === 500000 && salEst.months[2] === 700000 && !salEst.payslipMonths)
  const slips = [{ id: 's1', employee: 'בדיקה', work_month: '2031-02-01', gross: 800000, employerBl: 40000, employerRelated: 100000 }]
  const p = L.buildConsolePnl({ ...base, movements, payslips: slips })
  const acc = (n) => p.sections.flatMap((s) => s.accounts).find((a) => a.account === n)
  check('payslip month: gross replaces the bank', acc('שכר עבודה').months[1] === 800000 && acc('שכר עבודה').items[1].every((i) => i.kind === 'payslip'))
  check('other months keep the estimate', acc('שכר עבודה').months[0] === 500000 && acc('שכר עבודה').months[2] === 700000)
  check('employer ב"ל + נלוות from the payslip', acc('ביטוח לאומי מעביד').months[1] === 40000 && acc('נלוות לשכר עבודה').months[1] === 100000)
  check('payslipMonths flags + estimated (mixed)', acc('שכר עבודה').payslipMonths[1] === true && acc('שכר עבודה').estimated === true)
  const only = L.buildConsolePnl({ ...base, movements: [], payslips: slips })
  check('all months from payslips → not estimated', only.sections.flatMap((s) => s.accounts).find((a) => a.account === 'שכר עבודה').estimated === false)
  const idit = [{ section: 'שכר עבודה', account: 'שכר עבודה', kind: 'line', amounts: [0, 7000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], total: 7000 }]
  const cmp = L.compareWithIdit(only, idit)
  const row = cmp.sections.flatMap((s) => s.rows).find((r) => r.account === 'שכר עבודה')
  const reasons = L.diffReasons(cmp, row, 1, { year: 2031, missing: [], pending: [], vatBp: 1800 })
  check('payslip month difference → reason "payslip", not "estimated"', reasons.some((r) => r.kind === 'payslip') && !reasons.some((r) => r.kind === 'estimated'), JSON.stringify(reasons))
  check('missingPayslips: a gap inside the span', eq(L.missingPayslips([{ employee: 'א', work_month: '2031-01-01' }, { employee: 'א', work_month: '2031-03-01' }]), [{ employee: 'א', work_month: '2031-02-01' }]))
  check('PAYROLL_MAPPING covers the three lines', L.PAYROLL_MAPPING.map((m) => m.account).sort().join() === ['ביטוח לאומי מעביד', 'נלוות לשכר עבודה', 'שכר עבודה'].sort().join())
}

// ── cash flow ──
{
  const exp = (id, name, amount, extra = {}) => ({ id, name, category: 'payroll', amount_agorot: amount, includes_vat: false, frequency: 'monthly', day_of_month: 9, start_month: '2031-01-01', end_month: null, installments_count: null, review_note: null, active: true, payment_method: 'bank', ...extra })
  const expenses = [exp('e1', 'משכורת בדיקה', 1200000), exp('e2', 'פנסיה בדיקה', 160000), exp('e3', 'משכורת אורן', 1500000), exp('e4', 'משכורת שנייה', 500000)]
  const slip = (key, name, wm, net, extra = {}) => ({ employee_key: key, display_name: name, employee_name: name, work_month: wm, net, final_payslip: false, is_current: true, status: 'ok', ...extra })
  const slips = [slip('p:1', 'בדיקה טסטית', '2031-03-01', 782500), slip('p:1', 'בדיקה טסטית', '2031-02-01', 700000, { is_current: false }), slip('p:2', 'שנייה לדוגמה', '2031-03-01', 429200, { final_payslip: true })]
  const ps = L.salaryPayslips(expenses, slips)
  check('salary row ↔ employee (not the pension row, not Oren)', ps.length === 2 && ps.every((x) => x.expenseId === 'e1' || x.expenseId === 'e4'), JSON.stringify(ps))
  check('net of W → paid in W+1; only the current version', ps.find((x) => x.expenseId === 'e1').payYm === '2031-04' && ps.find((x) => x.expenseId === 'e1').net === 782500)
  check('lastPayslipOf', eq(L.lastPayslipOf(expenses[0], slips), { net: 782500, workMonth: '2031-03-01', final: false }) && L.lastPayslipOf(expenses[1], slips) === null)
  const input = {
    today: '2031-04-01', settings: L.DEFAULT_SETTINGS, expenses, balances: [{ id: 'b', as_of: '2031-04-01', amount_agorot: 0, note: null }], events: [], deals: [], clients: [],
    bonuses: [{ employee: 'בדיקה טסטית', month: '2031-03', amount: 120000, forecast: false }, { employee: 'בדיקה טסטית', month: '2031-04', amount: 210000, forecast: true }],
    includePrivate: true, includeOverdue: true, includePlanned: true, horizon: 4,
  }
  const before = L.buildCashflow(input)
  const after = L.buildCashflow({ ...input, payslips: ps })
  const lines = (r, ym, key) => r.months.find((m) => m.key === ym).out.filter((l) => l.itemKey === key || l.id.startsWith(key + ':'))
  const firstOut = before.months[0]
  check('engine shape (out)', Array.isArray(firstOut?.out), Object.keys(firstOut ?? {}).join(','))
  const a4 = lines(after, '2031-04', 'e1')[0]
  check('April salary = the March payslip net', a4?.amount === 782500 && /לפי תלוש 03\/2031/.test(a4.desc) && a4.flag === 'לפי תלוש', JSON.stringify(a4))
  check('May salary = the fixed row again', lines(after, '2031-05', 'e1')[0]?.amount === 1200000)
  check('bonus of March (paid in April) is inside the payslip net → dropped', lines(before, '2031-04', 'bonus:בדיקה טסטית').length === 1 && lines(after, '2031-04', 'bonus:בדיקה טסטית').length === 0)
  check('bonus of April (no payslip yet) stays', lines(after, '2031-05', 'bonus:בדיקה טסטית').length === 1)
  check('final payslip: paid in April, no salary after', lines(after, '2031-04', 'e4')[0]?.amount === 429200 && lines(after, '2031-05', 'e4').length === 0 && lines(before, '2031-05', 'e4').length === 1)
  check('other rows untouched (pension, Oren)', eq(lines(before, '2031-05', 'e2'), lines(after, '2031-05', 'e2')) && eq(lines(before, '2031-04', 'e3'), lines(after, '2031-04', 'e3')))
  check('no payslips → byte-identical output', JSON.stringify(L.buildCashflow({ ...input, payslips: [] })) === JSON.stringify(before))
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
