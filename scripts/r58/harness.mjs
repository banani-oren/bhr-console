// Repair 58 QA harness: the REAL paperless-invoice AND paperless-receipt handler.ts (bundled by rolldown) against the REAL
// database with a MOCK Paperless (test wiring only — the deployed functions can never reach it). Real Paperless is never called.
// Covers: sTaxConfirm stored + returned; empty above ₪5,000 → allocation_missing (R2 guard); ≤ ₪5,000 → not missing;
// the all-zeros preview placeholder counts as empty; iCode 11 → failed + the Hebrew message; reconcile/search fills the value;
// the column is server-only; changing/releasing the document number clears it. [TEST-R58] data only.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, signIn, makeDeal, makeInvoicedDeal, getEvent } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
async function load(fn) {
  writeFileSync(`${tmp}/r58-${fn}-entry.ts`, [
    `export { handle } from '${root}/supabase/functions/${fn}/handler.ts'`,
    `export { PaperlessError } from '${root}/supabase/functions/${fn}/lib/paperless.ts'`,
  ].join('\n') + '\n')
  execSync(`npx rolldown "${tmp}/r58-${fn}-entry.ts" --format esm --platform node -o "${tmp}/r58-${fn}.bundle.mjs"`, { stdio: 'pipe' })
  return import(pathToFileURL(`${tmp}/r58-${fn}.bundle.mjs`).href + '?t=' + Date.now())
}
const INV = await load('paperless-invoice')
const RC = await load('paperless-receipt')
const PErr = INV.PaperlessError

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 5, 6, 7])
const S3 = 'https://ezradb.s3.eu-west-1.amazonaws.com/documents/2612/r58.pdf'
const TAX = '20261208120000000340999999'
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
function mock(handlers = {}) {
  const calls = []
  return {
    calls,
    put: async (path, body) => {
      calls.push({ path, body: JSON.parse(JSON.stringify(body)) })
      const h = handlers[path]
      if (!h) throw new Error('mock: unexpected call ' + path)
      return typeof h === 'function' ? await h(body) : h
    },
    download: async () => PDF,
  }
}
const adm = await signIn('admin')
const deps = (m) => ({ userClient: adm.client, admin: svc, put: m.put, download: m.download, now: () => new Date() })
const bill = (m, body) => INV.handle(body, adm.id, deps(m))
const rcpt = (m, body) => RC.handle(body, adm.id, deps(m))
const uniq = () => String(70000 + Math.floor(Math.random() * 20000))
// A single-event deal (100%) of `amount` ₪ before VAT.
const oneEvent = (amount, opts = {}) => makeDeal({ fake: true, events: [{ amount, status: 'to_bill' }], ...opts })
const invoiced = (amount) => makeInvoicedDeal({ fake: true, events: [{ amount, status: 'to_bill' }], eventIndex: 0, invoiceNumber: uniq() })
const totalAg = (amount) => Math.round(amount * 100 * 1.18)
const lines = (amount) => ({ main: { method: 2, amount_agorot: totalAg(amount) }, withholding_agorot: null })

console.log('— חשבון עסקה (paperless-invoice) —')
{
  const d = await oneEvent(6000), num = uniq()
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sDocumentID: 'd' + num, sURL: S3, sTaxConfirm: TAX }] } })
  const r = await bill(m, { action: 'issue', event_id: d.events[0].id })
  const ev = await getEvent(d.events[0].id)
  check('bill ₪6,000 + sTaxConfirm → ok', r.json.ok === true, JSON.stringify(r.json))
  check('  stored paperless_tax_confirm', ev.paperless_tax_confirm === TAX, ev.paperless_tax_confirm)
  check('  response tax_confirm + allocation_missing=false', r.json.tax_confirm === TAX && r.json.allocation_missing === false)
  check('  invoice number written (unchanged flow)', ev.invoice_number === num && ev.paperless_issue_status === 'issued' && ev.status === 'billed')
  check('  no create field for allocation sent (swagger has none)', !JSON.stringify(m.calls[0].body).includes('TaxConfirm'))

  // the column is server-only: the admin's own JWT cannot write it
  const w = await adm.client.from('billing_events').update({ paperless_tax_confirm: '123456789' }).eq('id', ev.id).select('id')
  check('  admin JWT cannot write paperless_tax_confirm (guard)', !!w.error && /server_only|42501/.test(JSON.stringify(w.error)), JSON.stringify(w))

  // "בטל הפקה" (release RPC) clears it together with the number
  const rel = await adm.client.rpc('bhr_release_paperless_issue', { p_event_id: ev.id, p_confirmed: true })
  const ev2 = await getEvent(ev.id)
  check('  release → invoice number AND allocation cleared', !rel.error && ev2.invoice_number === null && ev2.paperless_tax_confirm === null, JSON.stringify(rel.error ?? ev2.paperless_tax_confirm))
}
{
  const d = await oneEvent(6000), num = uniq()
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sDocumentID: 'd' + num, sURL: S3 }] } })
  const r = await bill(m, { action: 'issue', event_id: d.events[0].id })
  check('bill ₪6,000 WITHOUT sTaxConfirm → ok + allocation_missing=true (R2 guard)', r.json.ok === true && r.json.tax_confirm === null && r.json.allocation_missing === true, JSON.stringify(r.json))
  check('  stored value stays NULL', (await getEvent(d.events[0].id)).paperless_tax_confirm === null)
  check('  exactly one Paperless call (no extra search when the PDF arrived)', m.calls.length === 1)
}
{
  const d = await oneEvent(5000), num = uniq()
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sURL: S3 }] } })
  const r = await bill(m, { action: 'issue', event_id: d.events[0].id })
  check('bill exactly ₪5,000 without sTaxConfirm → NOT missing (threshold is "above")', r.json.ok === true && r.json.allocation_missing === false, JSON.stringify(r.json))
}
{
  const d = await oneEvent(5000.01), num = uniq()
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sURL: S3, sTaxConfirm: '000000000000000000' }] } })
  const r = await bill(m, { action: 'issue', event_id: d.events[0].id })
  check('bill ₪5,000.01 with the all-zeros placeholder → treated as empty → missing', r.json.ok === true && r.json.tax_confirm === null && r.json.allocation_missing === true, JSON.stringify(r.json))
}
{
  const d = await oneEvent(6000)
  const m = mock({ '/api/invoices/create': () => { throw new PErr(11, 'TaxConfirmationError', 400, 'בעיה בקבלת מספר הקצאה. יש לוודא חיבור לרשות המיסים') } })
  const r = await bill(m, { action: 'issue', event_id: d.events[0].id })
  const ev = await getEvent(d.events[0].id)
  check('bill iCode 11 → ok:false + MSG_ALLOCATION', r.json.ok === false && r.json.iCode === 11 && r.json.error === 'שגיאת מספר הקצאה — יש לחדש את החיבור לחשבונית ישראל בפייפרלס', JSON.stringify(r.json))
  check('  row → failed, no number, no allocation', ev.paperless_issue_status === 'failed' && ev.invoice_number === null && ev.paperless_tax_confirm === null && ev.paperless_issue_error === r.json.error)
}
{
  // create returns the number but no PDF URL → the ONE fallback search fills the PDF AND the allocation number
  const d = await oneEvent(7000), num = uniq()
  const m = mock({
    '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sDocumentID: 'd' + num }] },
    '/api/documents/search': { documents: [{ sInvoiceType: 'Bill', sDocNumber: num, sURL: S3, iAmount100: 700000, sTaxConfirm: TAX }] },
  })
  const r = await bill(m, { action: 'issue', event_id: d.events[0].id })
  const ev = await getEvent(d.events[0].id)
  check('bill create without URL/allocation → fallback search fills both', r.json.ok === true && r.json.tax_confirm === TAX && ev.paperless_tax_confirm === TAX && !!ev.paperless_pdf_path, JSON.stringify(r.json))
  check('  calls: create + ONE search', m.calls.map((c) => c.path).join(',') === '/api/invoices/create,/api/documents/search')
}
{
  // reconcile an 'unknown' bill: the search result carries the allocation, confirm stores it (no second Paperless call)
  const d = await oneEvent(8000), num = uniq()
  await svc.from('billing_events').update({ paperless_issue_status: 'unknown', paperless_issue_started_at: new Date().toISOString() }).eq('id', d.events[0].id)
  const m = mock({ '/api/documents/search': { documents: [{ sInvoiceType: 'Bill', sDocNumber: num, sDocumentID: 'd' + num, dt: '2026-12-08T00:00:00', sURL: S3, iAmount100: 800000, iVAT100: 144000, sTaxConfirm: TAX }] } })
  const s = await bill(m, { action: 'reconcile', event_id: d.events[0].id })
  check('reconcile search → match carries tax_confirm', s.json.ok === true && s.json.matches?.[0]?.tax_confirm === TAX, JSON.stringify(s.json))
  const mt = s.json.matches[0]
  const c = await bill(m, { action: 'reconcile', event_id: d.events[0].id, resolution: 'confirm', number: mt.number, document_id: mt.document_id, amount_agorot: mt.amount_agorot, doc_date: mt.date, url: mt.url, tax_confirm: mt.tax_confirm })
  const ev = await getEvent(d.events[0].id)
  check('  confirm → stored, issued, no second search', c.json.ok === true && ev.paperless_tax_confirm === TAX && ev.paperless_issue_status === 'issued' && m.calls.length === 1, JSON.stringify(c.json))
  const bad = await oneEvent(8000)
  await svc.from('billing_events').update({ paperless_issue_status: 'unknown', paperless_issue_started_at: new Date().toISOString() }).eq('id', bad.events[0].id)
  const c2 = await bill(mock(), { action: 'reconcile', event_id: bad.events[0].id, resolution: 'confirm', number: uniq(), amount_agorot: 800000, tax_confirm: "1'; drop table x;--" })
  check('  a non-digit tax_confirm is dropped, never stored', c2.json.ok === true && (await getEvent(bad.events[0].id)).paperless_tax_confirm === null, JSON.stringify(c2.json))
}
{
  // a hand edit of the number (service role here = any writer) clears the old allocation
  const d = await oneEvent(6000), num = uniq()
  await bill(mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sURL: S3, sTaxConfirm: TAX }] } }), { action: 'issue', event_id: d.events[0].id })
  await svc.from('billing_events').update({ invoice_number: num + '9' }).eq('id', d.events[0].id)
  check('number changed by hand → allocation cleared (trigger)', (await getEvent(d.events[0].id)).paperless_tax_confirm === null)
  // an unrelated edit (e.g. invoice_sent) keeps it
  const d2 = await oneEvent(6000), n2 = uniq()
  await bill(mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: n2, sURL: S3, sTaxConfirm: TAX }] } }), { action: 'issue', event_id: d2.events[0].id })
  const e = await adm.client.from('billing_events').update({ invoice_sent: true }).eq('id', d2.events[0].id).select('id')
  check('unrelated admin edit (נשלח ללקוח) → allocation kept, no guard error', !e.error && (await getEvent(d2.events[0].id)).paperless_tax_confirm === TAX, JSON.stringify(e.error))
}

console.log('— חשבונית מס/קבלה (paperless-receipt) —')
{
  const d = await invoiced(6000), num = uniq()
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sDocumentID: 'r' + num, sURL: S3, sTaxConfirm: TAX }] } })
  const r = await rcpt(m, { action: 'issue', event_id: d.ev.id, payments: lines(6000) })
  const ev = await getEvent(d.ev.id)
  check('receipt ₪6,000 + sTaxConfirm → stored + returned', r.json.ok === true && ev.paperless_receipt_tax_confirm === TAX && r.json.tax_confirm === TAX && r.json.allocation_missing === false, JSON.stringify(r.json))
  check('  receipt flow unchanged: paid, receipt number, payment date kept', ev.status === 'paid' && ev.receipt_number === num && ev.payment_date === '2026-12-07')
  check('  bill allocation untouched by the receipt', ev.paperless_tax_confirm === null)
  const rel = await rcpt(mock(), { action: 'release', event_id: d.ev.id, confirmed: true })
  const ev2 = await getEvent(d.ev.id)
  check('  receipt "בטל הפקה" → receipt allocation cleared', rel.json.ok === true && ev2.receipt_number === null && ev2.paperless_receipt_tax_confirm === null, JSON.stringify(rel.json))
}
{
  const d = await invoiced(6000), num = uniq()
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sURL: S3 }] } })
  const r = await rcpt(m, { action: 'issue', event_id: d.ev.id, payments: lines(6000) })
  check('receipt ₪6,000 WITHOUT sTaxConfirm → allocation_missing=true', r.json.ok === true && r.json.tax_confirm === null && r.json.allocation_missing === true, JSON.stringify(r.json))
}
{
  const d = await invoiced(3000), num = uniq()
  const r = await rcpt(mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: num, sURL: S3 }] } }), { action: 'issue', event_id: d.ev.id, payments: lines(3000) })
  check('receipt ₪3,000 without sTaxConfirm → not missing', r.json.ok === true && r.json.allocation_missing === false, JSON.stringify(r.json))
}
{
  const d = await invoiced(6000)
  const m = mock({ '/api/invoices/create': () => { throw new RC.PaperlessError(11, 'TaxConfirmationError', 400, 'בעיה בקבלת מספר הקצאה') } })
  const r = await rcpt(m, { action: 'issue', event_id: d.ev.id, payments: lines(6000) })
  const ev = await getEvent(d.ev.id)
  check('receipt iCode 11 → failed + MSG_ALLOCATION, not paid', r.json.ok === false && r.json.error === 'שגיאת מספר הקצאה — יש לחדש את החיבור לחשבונית ישראל בפייפרלס' && ev.paperless_receipt_status === 'failed' && ev.receipt_number === null && ev.status === 'billed', JSON.stringify(r.json))
}
{
  const d = await invoiced(6000), num = uniq()
  await svc.from('billing_events').update({ paperless_receipt_status: 'unknown', paperless_receipt_started_at: new Date().toISOString() }).eq('id', d.ev.id)
  const m = mock({ '/api/documents/search': { documents: [{ sInvoiceType: 'InvoiceReceipt', sDocNumber: num, sDocumentID: 'r' + num, dt: '2026-12-08T00:00:00', sURL: S3, iAmount100: 600000, iVAT100: 108000, sTaxConfirm: TAX }] } })
  const s = await rcpt(m, { action: 'reconcile', event_id: d.ev.id })
  const mt = s.json.matches?.[0]
  check('receipt reconcile search → tax_confirm in the match', s.json.ok === true && mt?.tax_confirm === TAX, JSON.stringify(s.json))
  const c = await rcpt(m, { action: 'reconcile', event_id: d.ev.id, resolution: 'confirm', number: mt.number, document_id: mt.document_id, amount_agorot: mt.amount_agorot, doc_date: mt.date, url: mt.url, tax_confirm: mt.tax_confirm })
  check('  confirm → stored, no second call', c.json.ok === true && (await getEvent(d.ev.id)).paperless_receipt_tax_confirm === TAX && m.calls.length === 1, JSON.stringify(c.json))
}
{
  // create without URL → ONE fallback search fills PDF + allocation
  const d = await invoiced(6000), num = uniq()
  const m = mock({
    '/api/invoices/create': { invoices: [{ sInvoiceNumber: num }] },
    '/api/documents/search': { documents: [{ sInvoiceType: 'InvoiceReceipt', sDocNumber: num, sURL: S3, iAmount100: 600000, sTaxConfirm: TAX }] },
  })
  const r = await rcpt(m, { action: 'issue', event_id: d.ev.id, payments: lines(6000) })
  check('receipt create without URL → fallback search fills the allocation', r.json.ok === true && r.json.tax_confirm === TAX && (await getEvent(d.ev.id)).paperless_receipt_tax_confirm === TAX, JSON.stringify(r.json))
}

console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
