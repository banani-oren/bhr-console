// Repair 60 QA harness: the REAL paperless-invoice AND paperless-receipt handler.ts (bundled by rolldown) against the REAL
// database + storage with a MOCK Paperless (test wiring only — the deployed functions can never reach it). Real Paperless is
// never called. Covers "רענן מספר הקצאה": value + new PDF path (old kept), identical PDF → no new path, still empty → message,
// iCode 5 → nothing changes, not found, already filled → no call, hand-typed row → refused, receipt variant, role gate,
// the deep-link URL, and the R2 gate rule after the value arrives. [TEST-R60] data only.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, signIn, makeDeal, makeInvoicedDeal, getEvent } from './lib.mjs'
import { SIGN_KEY, rdoc, linkReceipt } from '../r61/link.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
async function load(fn) {
  writeFileSync(`${tmp}/r60-${fn}-entry.ts`, [
    `export { handle } from '${root}/supabase/functions/${fn}/handler.ts'`,
    `export { PaperlessError } from '${root}/supabase/functions/${fn}/lib/paperless.ts'`,
    `export * as bill from '${root}/supabase/functions/${fn}/lib/paperlessBill.ts'`,
  ].join('\n') + '\n')
  execSync(`npx rolldown "${tmp}/r60-${fn}-entry.ts" --format esm --platform node -o "${tmp}/r60-${fn}.bundle.mjs"`, { stdio: 'pipe' })
  return import(pathToFileURL(`${tmp}/r60-${fn}.bundle.mjs`).href + '?t=' + Date.now())
}
const INV = await load('paperless-invoice')
const RC = await load('paperless-receipt')
const L = INV.bill

const PDF1 = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 1, 1, 1]) // as issued (no allocation)
const PDF2 = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 2, 2, 2, 2]) // the copy that prints it
const S3 = 'https://ezradb.s3.eu-west-1.amazonaws.com/documents/2612/r60.pdf'
const TAX9 = '343417733' // 9 digits, like the real 10184 value
const MSG_STILL = 'פייפרלס עדיין לא החזיר מספר הקצאה — נסה שוב בעוד כמה דקות'
const MSG_BUSY = 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות'
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
function mock(handlers = {}, pdf = PDF1) {
  const calls = []
  return {
    calls,
    put: async (path, body) => {
      calls.push({ path, body: JSON.parse(JSON.stringify(body)) })
      const h = handlers[path]
      if (!h) throw new Error('mock: unexpected call ' + path)
      return typeof h === 'function' ? await h(body) : h
    },
    download: async () => pdf,
  }
}
const adm = await signIn('admin')
const deps = (m, userId = adm.id, client = adm.client) => ({ userClient: client, admin: svc, put: m.put, download: m.download, now: () => new Date(), signKey: SIGN_KEY })
const bill = (m, body) => INV.handle(body, adm.id, deps(m))
const rcpt = (m, body) => RC.handle(body, adm.id, deps(m))
const uniq = () => String(80000 + Math.floor(Math.random() * 15000))
const stored = async (path) => { const { data } = await svc.storage.from('paperless-invoices').download(path); return data ? new Uint8Array(await data.arrayBuffer()) : null }
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i])
const totalAg = (amount) => Math.round(amount * 100 * 1.18)
const lines = (amount) => ({ main: { method: 2, amount_agorot: totalAg(amount) }, withholding_agorot: null })

/** A console-issued bill (mock create WITHOUT sTaxConfirm, like 10184) with the issued PDF stored. */
async function issuedBill(amount = 10080) {
  const d = await makeDeal({ fake: true, events: [{ amount, status: 'to_bill' }] })
  const num = uniq(), docId = 'r60' + num
  const r = await bill(mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sDocumentID: docId, sURL: S3 }] } }), { action: 'issue', event_id: d.events[0].id })
  if (!r.json.ok) throw new Error('issue: ' + JSON.stringify(r.json))
  return { id: d.events[0].id, num, docId, ev: await getEvent(d.events[0].id), res: r.json }
}
const billHit = (num, extra = {}) => ({ documents: [{ sInvoiceType: 'Bill', sDocNumber: num, sDocumentID: 'x', sURL: S3, iAmount100: 1008000, ...extra }] })

console.log('— deep link + rule —')
check('paperlessDocumentUrl(uvepvqwzk9)', L.paperlessDocumentUrl('uvepvqwzk9') === 'https://www.paperless.tax/admin/document;sDocumentID=uvepvqwzk9', L.paperlessDocumentUrl('uvepvqwzk9'))
check('paperlessDocumentUrl(null/empty) → null', L.paperlessDocumentUrl(null) === null && L.paperlessDocumentUrl('  ') === null)
check('9-digit value is a clean allocation (no format validation)', L.cleanTaxConfirm(TAX9) === TAX9 && L.allocationMissing(1008000, TAX9) === false)
check('allocationPdfPath keeps the folder + adds -alloc-<ts>', /^c\/10184-alloc-\d{14}\.pdf$/.test(L.allocationPdfPath('c/10184.pdf', new Date())), L.allocationPdfPath('c/10184.pdf', new Date()))
check('MSG_NO_ALLOCATION = the Repair 60 text', L.MSG_NO_ALLOCATION.startsWith('לא התקבל מספר הקצאה. יש לבקש אותו בפייפרלס: פתח את המסמך ← תפריט הפעולות') && L.MSG_NO_ALLOCATION.includes("'רענן מספר הקצאה'"))

console.log('— חשבון עסקה: רענן מספר הקצאה —')
{
  const b = await issuedBill()
  check('setup: issued above ₪5,000 without a value → allocation_missing + document_id returned', b.res.allocation_missing === true && b.res.document_id === b.docId && b.ev.paperless_tax_confirm === null, JSON.stringify(b.res))
  const oldPath = b.ev.paperless_pdf_path
  const m = mock({ '/api/documents/search': billHit(b.num, { sTaxConfirm: TAX9 }) }, PDF2)
  const r = await bill(m, { action: 'refresh_allocation', event_id: b.id })
  const ev = await getEvent(b.id)
  check('refresh → ok, tax_confirm returned', r.json.ok === true && r.json.tax_confirm === TAX9 && r.json.allocation_missing === false, JSON.stringify(r.json))
  check('  ONE documents.search with number + client + window from invoice date', m.calls.length === 1 && m.calls[0].path === '/api/documents/search' && m.calls[0].body.sDocNumber === b.num && m.calls[0].body.sClientID === 'r45fakeid0' && m.calls[0].body.dtStart <= ev.invoice_date + 'T00:00:00', JSON.stringify(m.calls))
  check('  value stored', ev.paperless_tax_confirm === TAX9)
  check('  event points at a NEW PDF path (-alloc-)', ev.paperless_pdf_path !== oldPath && /-alloc-\d{14}\.pdf$/.test(ev.paperless_pdf_path) && r.json.pdf_replaced === true, ev.paperless_pdf_path)
  check('  new file = the re-downloaded copy', same(await stored(ev.paperless_pdf_path), PDF2))
  check('  previous PDF kept (not deleted)', same(await stored(oldPath), PDF1))
  check('  R2 gate gone (allocationMissing false with the stored value)', L.allocationMissing(1008000, ev.paperless_tax_confirm) === false)
  check('  status / number untouched', ev.status === 'billed' && ev.invoice_number === b.num && ev.paperless_issue_status === 'issued')
  const m2 = mock()
  const r2 = await bill(m2, { action: 'refresh_allocation', event_id: b.id })
  check('  second click with a value → no Paperless call, already', r2.json.ok === true && r2.json.already === true && m2.calls.length === 0, JSON.stringify(r2.json))
}
{
  const b = await issuedBill()
  const r = await bill(mock({ '/api/documents/search': billHit(b.num, { sTaxConfirm: TAX9 }) }, PDF1), { action: 'refresh_allocation', event_id: b.id })
  const ev = await getEvent(b.id)
  check('identical PDF → value stored, path unchanged, pdf_replaced=false', r.json.ok === true && ev.paperless_tax_confirm === TAX9 && ev.paperless_pdf_path === b.ev.paperless_pdf_path && r.json.pdf_replaced === false, JSON.stringify(r.json))
}
{
  const b = await issuedBill()
  const r = await bill(mock({ '/api/documents/search': billHit(b.num) }, PDF2), { action: 'refresh_allocation', event_id: b.id })
  const ev = await getEvent(b.id)
  check('still empty → message, nothing changes', r.json.ok === true && r.json.tax_confirm === null && r.json.message === MSG_STILL && ev.paperless_tax_confirm === null && ev.paperless_pdf_path === b.ev.paperless_pdf_path, JSON.stringify(r.json))
  const r0 = await bill(mock({ '/api/documents/search': billHit(b.num, { sTaxConfirm: '000000000000000000' }) }, PDF2), { action: 'refresh_allocation', event_id: b.id })
  check('  preview placeholder (all zeros) counts as empty', r0.json.ok === true && r0.json.tax_confirm === null && (await getEvent(b.id)).paperless_tax_confirm === null, JSON.stringify(r0.json))
}
{
  const b = await issuedBill()
  const r = await bill(mock({ '/api/documents/search': () => { throw new INV.PaperlessError(5, MSG_BUSY, 400, 'too many') } }, PDF2), { action: 'refresh_allocation', event_id: b.id })
  const ev = await getEvent(b.id)
  check('iCode 5 → busy message, nothing changes', r.json.ok === false && r.json.error === MSG_BUSY && r.json.iCode === 5 && ev.paperless_tax_confirm === null && ev.paperless_pdf_path === b.ev.paperless_pdf_path && ev.paperless_issue_status === 'issued', JSON.stringify(r.json))
}
{
  const b = await issuedBill()
  const r = await bill(mock({ '/api/documents/search': { documents: [{ sInvoiceType: 'InvoiceReceipt', sDocNumber: b.num, sTaxConfirm: TAX9 }] } }), { action: 'refresh_allocation', event_id: b.id })
  check('only a non-Bill with that number → not found, nothing stored', r.json.ok === false && r.json.code === 'not_found_in_paperless' && (await getEvent(b.id)).paperless_tax_confirm === null, JSON.stringify(r.json))
}
{
  const b = await issuedBill()
  const r = await bill(mock({ '/api/documents/search': billHit(b.num, { sTaxConfirm: TAX9, sURL: 'https://evil.example.com/x.pdf' }) }, PDF2), { action: 'refresh_allocation', event_id: b.id })
  const ev = await getEvent(b.id)
  check('non-S3 PDF URL → value stored, PDF not replaced + message', r.json.ok === true && ev.paperless_tax_confirm === TAX9 && ev.paperless_pdf_path === b.ev.paperless_pdf_path && !!r.json.pdf_message, JSON.stringify(r.json))
}
{
  const d = await makeInvoicedDeal({ fake: true, events: [{ amount: 10080, status: 'to_bill' }], eventIndex: 0, invoiceNumber: uniq() })
  const m = mock()
  const r = await bill(m, { action: 'refresh_allocation', event_id: d.ev.id })
  check('hand-typed bill (not console-issued) → refused, no Paperless call', r.json.ok === false && r.json.code === 'not_issued' && m.calls.length === 0, JSON.stringify(r.json))
}
{
  const b = await issuedBill()
  const mn = await signIn('administration')
  const m = mock()
  const r = await INV.handle({ action: 'refresh_allocation', event_id: b.id }, mn.id, deps(m, mn.id, mn.client))
  const rr = await RC.handle({ action: 'refresh_allocation', event_id: b.id }, mn.id, deps(m, mn.id, mn.client))
  check('מנהלה → 403 on both functions, no call', r.status === 403 && rr.status === 403 && m.calls.length === 0)
}

console.log('— חשבונית מס/קבלה: רענן מספר הקצאה —')
{
  const d = await makeInvoicedDeal({ fake: true, events: [{ amount: 12600, status: 'to_bill' }], eventIndex: 0, invoiceNumber: uniq() })
  const num = uniq(), docId = 'r60r' + num
  // Repair 61: the receipt is a linked "מסמך המשך" (the console never issues one).
  const iss = (await linkReceipt(rcpt, mock, d.ev.id, rdoc(num, { amount: 1260000, vat: 226800, docId, url: S3 }))).c
  const ev0 = await getEvent(d.ev.id)
  check('setup: receipt linked without a value → allocation_missing + document_id', iss?.json.ok === true && iss.json.allocation_missing === true && iss.json.document_id === docId && ev0.paperless_receipt_tax_confirm === null, JSON.stringify(iss?.json))
  const busy = await rcpt(mock({ '/api/documents/search': () => { throw new RC.PaperlessError(5, MSG_BUSY, 400, 'x') } }), { action: 'refresh_allocation', event_id: d.ev.id })
  check('  receipt iCode 5 → busy, nothing changes', busy.json.ok === false && busy.json.error === MSG_BUSY && (await getEvent(d.ev.id)).paperless_receipt_tax_confirm === null)
  const empty = await rcpt(mock({ '/api/documents/search': { documents: [{ sInvoiceType: 'InvoiceReceipt', sDocNumber: num, sURL: S3, sClientID: 'r45fakeid0' }] } }), { action: 'refresh_allocation', event_id: d.ev.id })
  check('  receipt still empty → message', empty.json.ok === true && empty.json.message === MSG_STILL)
  const m = mock({ '/api/documents/search': { documents: [{ sInvoiceType: 'Bill', sDocNumber: num, sTaxConfirm: '1', sClientID: 'r45fakeid0' }, { sInvoiceType: 'InvoiceReceipt', sDocNumber: num, sURL: S3, sTaxConfirm: '2', sClientID: 'otherCard01' }, { sInvoiceType: 'InvoiceReceipt', sDocNumber: num, sURL: S3, sTaxConfirm: TAX9, sClientID: 'r45fakeid0' }] } }, PDF2)
  const r = await rcpt(m, { action: 'refresh_allocation', event_id: d.ev.id })
  const ev = await getEvent(d.ev.id)
  check('  receipt refresh → its OWN value stored (InvoiceReceipt row, not the Bill)', r.json.ok === true && ev.paperless_receipt_tax_confirm === TAX9 && r.json.tax_confirm === TAX9, JSON.stringify(r.json))
  check('  receipt PDF → new receipts/…-alloc- path, old kept', /^receipts\/.+-alloc-\d{14}\.pdf$/.test(ev.paperless_receipt_pdf_path) && same(await stored(ev.paperless_receipt_pdf_path), PDF2) && same(await stored(ev0.paperless_receipt_pdf_path), PDF1), ev.paperless_receipt_pdf_path)
  check('  receipt status/number/payment date untouched; bill allocation untouched', ev.status === 'paid' && ev.receipt_number === num && ev.payment_date === ev0.payment_date && ev.paperless_tax_confirm === null)
}

console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
