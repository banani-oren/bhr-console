// Repair 56 QA harness: the REAL paperless-receipt handler.ts (bundled by rolldown) against the REAL database with a MOCK
// Paperless. The mock exists only here (test wiring) — the deployed function can never reach it. Real Paperless is never called.
// ⚠ Updated by Repair 61 (Oren 2026-12-09): the console never issues a חשבונית מס/קבלה. Every check that used to issue one now
// asserts the server-side refusal ('receipt_issue_disabled'); the 'issued' state the later checks need is made by the Repair 61
// LINK flow (a "מסמך המשך" made in Paperless). The new link rules themselves are covered by scripts/r61/harness.mjs.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, sql, signIn, makeDeal, makeInvoicedDeal, getEvent, state } from './lib.mjs'
import { SIGN_KEY, rdoc, linkReceipt } from '../r61/link.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r56-entry.ts`, [
  `export { handle } from '${root}/supabase/functions/paperless-receipt/handler.ts'`,
  `export { PaperlessError } from '${root}/supabase/functions/paperless-receipt/lib/paperless.ts'`,
].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r56-entry.ts" --format esm --platform node -o "${tmp}/r56-handler.bundle.mjs"`, { stdio: 'pipe' })
const { handle: H, PaperlessError: PErr } = await import(pathToFileURL(`${tmp}/r56-handler.bundle.mjs`).href + '?t=' + Date.now())

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 5, 6, 7])
const S3 = 'https://ezradb.s3.eu-west-1.amazonaws.com/documents/2612/r.pdf'
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const todayJ = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const s = state()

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
    download: async (u) => { calls.push({ path: 'DOWNLOAD', body: { u } }); return PDF },
  }
}
const adm = await signIn('admin')
const run = (m, body, userId = adm.id, userClient = adm.client) => H(body, userId, { userClient, admin: svc, put: m.put, download: m.download, now: () => new Date(), signKey: SIGN_KEY })
const DISABLED = 'חשבונית מס/קבלה מופקת רק כמסמך המשך בפייפרלס'
const refused = (r) => r.json.ok === false && r.json.code === 'receipt_issue_disabled' && r.json.error === DISABLED
/** Repair 61: the 'issued' state = a linked "מסמך המשך" (₪600 + VAT on the default 30% split). */
const link = async (eventId, num, o = {}) => (await linkReceipt(run, mock, eventId, rdoc(num, { amount: 60000, vat: 10800, ...o }))).c
const createOk = (num) => ({ invoices: [{ sInvoiceNumber: String(num), sDocumentID: 'rdoc' + num, sURL: S3 }] })
const creates = (m) => m.calls.filter((c) => c.path === '/api/invoices/create')
// ₪600 before VAT → ₪708 total (70,800 agorot)
const lines = (main = 70800, w = null, method = 2, extra = {}) => ({ main: { method, amount_agorot: main, ...extra }, withholding_agorot: w })
const uniq = () => 30000 + Math.floor(Math.random() * 60000)

console.log('— roles: 403 for מנהלה and recruiter —')
{
  const m = mock()
  const d = await makeInvoicedDeal({ fake: true })
  for (const role of ['administration', 'recruiter']) {
    const u = await signIn(role)
    for (const action of ['preview', 'issue', 'reconcile', 'release', 'fetch_pdf']) {
      const r = await run(m, { action, event_id: d.ev.id, payments: lines(), confirmed: true }, u.id, u.client)
      check(`${role} ${action} → 403`, r.status === 403, JSON.stringify(r))
    }
    const rpc = await u.client.rpc('bhr_claim_paperless_receipt', { p_event_id: d.ev.id })
    check(`${role} claim RPC refused`, !!rpc.error, JSON.stringify(rpc))
    const bc = await u.client.rpc('bhr_set_bill_closed_manually', { p_event_id: d.ev.id, p_closed: true })
    check(`${role} "סגרתי בפייפרלס" RPC refused`, !!bc.error)
  }
  check('no Paperless call, no claim', m.calls.length === 0 && (await getEvent(d.ev.id)).paperless_receipt_status === null)
}

console.log('— Repair 61: every issue / preview request is refused (no eligibility case reaches Paperless) —')
{
  const m = mock({ '/api/invoices/create': createOk(1) })
  const noInv = await makeDeal({ fake: true })
  await svc.from('billing_events').update({ payment_date: '2026-12-07' }).eq('id', noInv.events[1].id)
  check('no חשבון עסקה → preview refused (receipt_issue_disabled)', refused(await run(m, { action: 'preview', event_id: noInv.events[1].id, payments: lines() })))
  const cases = [
    ['no payment date', { paymentDate: null }],
    ['future payment date', { paymentDate: '2099-01-01' }],
    ['unlinked client', { linked: false }],
    ['unapproved deal', { approved: false }],
    ['non-גיוס', { service: 'הדרכה' }],
    ['an eligible event', {}],
  ]
  for (const [name, o] of cases) {
    const d = await makeInvoicedDeal({ fake: true, ...o })
    const r = await run(m, { action: 'issue', event_id: d.ev.id, payments: lines() })
    check(`issue refused: ${name} → receipt_issue_disabled`, refused(r), JSON.stringify(r.json))
    check(`  ${name}: no claim written`, (await getEvent(d.ev.id)).paperless_receipt_status === null)
  }
  const hr = await makeInvoicedDeal({ fake: true })
  await svc.from('billing_events').update({ receipt_number: '11111', status: 'paid' }).eq('id', hr.ev.id)
  check('already has a receipt → issue refused', refused(await run(m, { action: 'issue', event_id: hr.ev.id, payments: lines() })))
  check('mock never called for a refused action', m.calls.length === 0, JSON.stringify(m.calls))
}

console.log('— payment lines are no longer accepted by the server (no create payload exists) —')
{
  const m = mock({ '/api/invoices/create': createOk(1) })
  const d = await makeInvoicedDeal({ fake: true })
  for (const [name, p] of [['sum ≠ total', lines(70000)], ['valid lines', lines()], ['no payments at all', undefined]]) {
    check(`preview with ${name} → refused`, refused(await run(m, { action: 'preview', event_id: d.ev.id, payments: p })))
  }
  check('no Paperless call', m.calls.length === 0)
}

console.log('— preview: refused, nothing written —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const m = mock({ '/api/invoices/create': { invoices: [{ sURL: 'https://ezradb.s3.eu-west-1.amazonaws.com/preview/x.jpg', sInvoiceNumber: '30126' }] } })
  const before = await getEvent(d.ev.id)
  const r = await run(m, { action: 'preview', event_id: d.ev.id, payments: lines(60000, 10800) })
  check('preview → receipt_issue_disabled', refused(r), JSON.stringify(r.json))
  check('ZERO Paperless calls (was: exactly one preview)', m.calls.length === 0)
  check('preview wrote nothing', JSON.stringify(before) === JSON.stringify(await getEvent(d.ev.id)))
}

console.log('— the "issued" state (now = a linked מסמך המשך) —')
let issued
{
  const d = await makeInvoicedDeal({ fake: true })
  const num = uniq()
  const ri = await run(mock({ '/api/invoices/create': createOk(num) }), { action: 'issue', event_id: d.ev.id, payments: lines() })
  check('issue refused (was: issue ok)', refused(ri), JSON.stringify(ri.json))
  const c = await link(d.ev.id, num)
  check('link ok', c?.json.ok === true && c.json.receipt_number === String(num), JSON.stringify(c?.json))
  const row = await getEvent(d.ev.id)
  check('receipt_number = N, status paid', row.receipt_number === String(num) && row.status === 'paid', `${row.receipt_number} ${row.status}`)
  check('payment_date kept (not replaced by today)', row.payment_date === '2026-12-07', row.payment_date)
  check('receipt date = the Paperless document date', row.paperless_receipt_date === '2026-12-08', row.paperless_receipt_date)
  check('status issued + document id', row.paperless_receipt_status === 'issued' && row.paperless_receipt_document_id === 'rd' + num)
  check('no payment lines stored (made in Paperless)', row.paperless_receipt_payments === null)
  check('PDF at receipts/<client>/<N>.pdf', row.paperless_receipt_pdf_path === `receipts/${d.clientId}/${num}.pdf`, row.paperless_receipt_pdf_path)
  const dl = await svc.storage.from('paperless-invoices').download(row.paperless_receipt_pdf_path)
  check('PDF object stored', !dl.error && (await dl.data.arrayBuffer()).byteLength === PDF.length)
  check('bill untouched (invoice_number / invoice_sent)', row.invoice_number === d.invoice && row.invoice_sent === d.ev.invoice_sent)
  check('bill not shown closed in the search → not marked closed', row.paperless_bill_closed_manually_at === null)
  issued = { ...d, num, row }

  const again = mock({ '/api/invoices/create': createOk(num + 1) })
  const r2 = await run(again, { action: 'issue', event_id: d.ev.id, payments: lines() })
  check('second issue refused, no Paperless call', refused(r2) && again.calls.length === 0, JSON.stringify(r2.json))
  const del = await adm.client.from('billing_events').delete().eq('id', d.ev.id).select('id')
  check('an event with a receipt cannot be deleted', !!del.error && /paperless_receipt_locked/.test(del.error.message), JSON.stringify(del))
  const am = await adm.client.from('billing_events').update({ amount: 999 }).eq('id', d.ev.id).select('id')
  check('an event with a receipt cannot be re-amounted', !!am.error && /paperless_receipt_locked/.test(am.error.message), JSON.stringify(am))
  const gw = await adm.client.from('billing_events').update({ paperless_receipt_status: null }).eq('id', d.ev.id).select('id')
  check('receipt columns are server-only for a browser admin', !!gw.error, JSON.stringify(gw))
}

console.log('— concurrent double click: exactly one link —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const num = uniq()
  const s = await run(mock({ '/api/documents/search': { documents: [rdoc(num, { amount: 60000, vat: 10800 })] } }), { action: 'link_search', event_id: d.ev.id })
  const tok = s.json.candidates[0].token
  const [a, b] = await Promise.all([run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: tok }), run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: tok })])
  check('one ok, one refused', [a, b].filter((x) => x.json.ok).length === 1 && [a, b].some((x) => x.json.code === 'has_receipt'), JSON.stringify([a.json, b.json]))
  check('ZERO create calls', creates(mock()).length === 0)
}

console.log('— legacy failed / unknown rows: issue refused, linking allowed —')
{
  const d = await makeInvoicedDeal({ fake: true })
  await svc.from('billing_events').update({ paperless_receipt_status: 'failed', paperless_receipt_error: 'legacy' }).eq('id', d.ev.id)
  check('failed row: issue refused', refused(await run(mock(), { action: 'issue', event_id: d.ev.id, payments: lines() })))
  check('failed row: link works', (await link(d.ev.id, uniq()))?.json.ok === true)
  const u = await makeInvoicedDeal({ fake: true })
  await svc.from('billing_events').update({ paperless_receipt_status: 'unknown', paperless_receipt_started_at: new Date().toISOString() }).eq('id', u.ev.id)
  const z = mock({ '/api/invoices/create': createOk(1) })
  check('unknown row: preview refused', refused(await run(z, { action: 'preview', event_id: u.ev.id, payments: lines() })))
  check('unknown row: issue refused', refused(await run(z, { action: 'issue', event_id: u.ev.id, payments: lines() })))
  check('unknown row: reconcile refused (retired)', refused(await run(z, { action: 'reconcile', event_id: u.ev.id })))
  check('no Paperless call', z.calls.length === 0)
  const del = await adm.client.from('billing_events').delete().eq('id', u.ev.id).select('id')
  check('unknown event cannot be deleted (guard trigger unchanged)', !!del.error)
  check('unknown row: link resolves it', (await link(u.ev.id, uniq()))?.json.ok === true && (await getEvent(u.ev.id)).paperless_receipt_status === 'issued')
}

console.log('— fetch_pdf for a linked receipt without a stored PDF —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const num = uniq()
  check('setup: linked', (await link(d.ev.id, num))?.json.ok === true)
  await svc.from('billing_events').update({ paperless_receipt_pdf_path: null }).eq('id', d.ev.id)
  const mf = mock({ '/api/documents/search': { documents: [{ sDocNumber: String(num), sURL: S3, sInvoiceType: 'InvoiceReceipt', sClientID: 'r45fakeid0' }, { sDocNumber: String(num), sURL: S3, sInvoiceType: 'InvoiceReceipt', sClientID: 'otherCard01' }] } })
  const rf = await run(mf, { action: 'fetch_pdf', event_id: d.ev.id })
  check('fetch_pdf → ONE search + stored', rf.json.ok && rf.json.pdf_path === `receipts/${d.clientId}/${num}.pdf` && mf.calls.filter((c) => c.path !== 'DOWNLOAD').length === 1, JSON.stringify(rf.json))
  const fb = mf.calls[0].body
  check('fetch_pdf search window starts at the receipt date − 1', fb.dtStart === '2026-12-07T00:00:00' && fb.sDocNumber === String(num), JSON.stringify(fb))
}

console.log('— "סגרתי בפייפרלס" RPC —')
{
  const r = await adm.client.rpc('bhr_set_bill_closed_manually', { p_event_id: issued.ev.id, p_closed: true })
  check('admin marks closed', !r.error && !!(await getEvent(issued.ev.id)).paperless_bill_closed_manually_at, JSON.stringify(r.error))
  const r2 = await adm.client.rpc('bhr_set_bill_closed_manually', { p_event_id: issued.ev.id, p_closed: false })
  check('admin un-marks', !r2.error && (await getEvent(issued.ev.id)).paperless_bill_closed_manually_at === null)
  const d = await makeInvoicedDeal({ fake: true })
  check('refused without an issued receipt', !!(await adm.client.rpc('bhr_set_bill_closed_manually', { p_event_id: d.ev.id, p_closed: true })).error)
}

console.log('— release ("בטל קישור") —')
{
  const m = mock()
  check('release needs confirmed:true', (await run(m, { action: 'release', event_id: issued.ev.id })).json.code === 'not_confirmed')
  await adm.client.rpc('bhr_set_bill_closed_manually', { p_event_id: issued.ev.id, p_closed: true })
  const r = await run(m, { action: 'release', event_id: issued.ev.id, confirmed: true })
  check('release ok + PDF moved to released/receipts/', r.json.ok && String(r.json.pdf_moved_to).startsWith(`released/receipts/${issued.clientId}/${issued.num}-`), JSON.stringify(r.json))
  const row = await getEvent(issued.ev.id)
  check('receipt + every receipt column cleared, bill-closed cleared', row.receipt_number === null && row.paperless_receipt_status === null && row.paperless_receipt_pdf_path === null && row.paperless_receipt_payments === null && row.paperless_bill_closed_manually_at === null)
  check('payment date KEPT, status back to billed, invoice untouched', row.payment_date === '2026-12-07' && row.status === 'billed' && row.invoice_number === issued.invoice, `${row.payment_date} ${row.status}`)
  const objs = (await sql(`select name from storage.objects where bucket_id = 'paperless-invoices' and name like '%receipts/${issued.clientId}/${issued.num}%'`)).body.map((o) => o.name)
  check('old PDF path is gone (moved, not deleted)', objs.length === 1 && objs[0].startsWith('released/'), JSON.stringify(objs))
  check('nothing to release now', (await run(m, { action: 'release', event_id: issued.ev.id, confirmed: true })).json.code === 'nothing')
  check('no Paperless call during release', m.calls.length === 0)
  const { data: audit } = await svc.from('audit_log').select('actor_id, changes').eq('row_id', issued.ev.id).order('id', { ascending: false }).limit(1)
  check('audit names the admin for the release', audit?.[0]?.actor_id === adm.id && audit[0].changes?.receipt_number?.new === null, JSON.stringify(audit?.[0]?.changes?.receipt_number))
  check('after release the row can be issued again → NO: refused', refused(await run(mock({ '/api/invoices/create': createOk(uniq()) }), { action: 'issue', event_id: issued.ev.id, payments: lines() })))
  check('after release the row can be LINKED again', (await link(issued.ev.id, uniq()))?.json.ok === true)
}

console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
