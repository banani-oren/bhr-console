// Repair 56 QA harness: the REAL paperless-receipt handler.ts (bundled by rolldown) against the REAL database with a MOCK
// Paperless. The mock exists only here (test wiring) — the deployed function can never reach it. Real Paperless is never called.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, sql, signIn, makeDeal, makeInvoicedDeal, getEvent, state } from './lib.mjs'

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
const run = (m, body, userId = adm.id, userClient = adm.client) => H(body, userId, { userClient, admin: svc, put: m.put, download: m.download, now: () => new Date() })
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

console.log('— eligibility (server re-check) —')
{
  const m = mock()
  const noInv = await makeDeal({ fake: true })
  await svc.from('billing_events').update({ payment_date: '2026-12-07' }).eq('id', noInv.events[1].id)
  check('no חשבון עסקה → "יש להפיק חשבון עסקה תחילה"', (await run(m, { action: 'preview', event_id: noInv.events[1].id, payments: lines() })).json.error === 'יש להפיק חשבון עסקה תחילה')
  const cases = [
    ['no payment date', { paymentDate: null }, 'no_payment_date'],
    ['future payment date', { paymentDate: '2099-01-01' }, 'future_payment_date'],
    ['unlinked client', { linked: false }, 'unlinked'],
    ['unapproved deal', { approved: false }, 'unapproved'],
    ['non-גיוס', { service: 'הדרכה' }, 'not_giyus'],
  ]
  for (const [name, o, code] of cases) {
    const d = await makeInvoicedDeal({ fake: true, ...o })
    const r = await run(m, { action: 'issue', event_id: d.ev.id, payments: lines() })
    check(`issue refused: ${name} → ${code}`, r.json.ok === false && r.json.code === code, JSON.stringify(r.json))
  }
  const hr = await makeInvoicedDeal({ fake: true })
  await svc.from('billing_events').update({ receipt_number: '11111', status: 'paid' }).eq('id', hr.ev.id)
  check('already has a receipt → has_receipt', (await run(m, { action: 'issue', event_id: hr.ev.id, payments: lines() })).json.code === 'has_receipt')
  check('mock never called for a refused action', m.calls.length === 0, JSON.stringify(m.calls))
}

console.log('— payment lines validation (server) —')
{
  const m = mock()
  const d = await makeInvoicedDeal({ fake: true })
  const bad = [
    ['sum ≠ total', lines(70000)],
    ['withholding makes sum too big', lines(70800, 1000)],
    ["check without a number", lines(70800, null, 1, { bank: '12', branch: '345', account: '678' })],
    ['credit without card suffix', lines(70800, null, 3, { credit_type: 2 })],
    ['app without app type', lines(70800, null, 5)],
    ['bad method', lines(70800, null, 7)],
    ['no payments at all', undefined],
  ]
  for (const [name, p] of bad) {
    const r = await run(m, { action: 'preview', event_id: d.ev.id, payments: p })
    check(`refused: ${name}`, r.json.ok === false && r.json.code === 'bad_payments', JSON.stringify(r.json))
  }
  const r = await run(m, { action: 'preview', event_id: d.ev.id, payments: lines(70000) })
  check('sum error is Hebrew with both ₪ amounts', /שונה מסך המסמך/.test(r.json.error) && r.json.error.includes('₪'), r.json.error)
  check('no Paperless call for invalid lines', m.calls.length === 0)
}

console.log('— preview (one call, nothing written) —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const m = mock({ '/api/invoices/create': { invoices: [{ sURL: 'https://ezradb.s3.eu-west-1.amazonaws.com/preview/x.jpg', sInvoiceNumber: '30126' }] } })
  const before = await getEvent(d.ev.id)
  const r = await run(m, { action: 'preview', event_id: d.ev.id, payments: lines(60000, 10800) })
  check('preview ok + expected number', r.json.ok && r.json.expected_number === '30126', JSON.stringify(r.json))
  check('exactly ONE Paperless call', m.calls.length === 1)
  const b = creates(m)[0].body
  check('iType 2 + bIsPreview + notify 1/1', b.type.iType === 2 && b.type.bIsPreview === true && b.type.iNotifyClientByEmail === 1 && b.type.iNotifyClientBySMS === 1, JSON.stringify(b.type))
  check('sUniqueID BHR-RC-<id>-PREVIEW', b.type.sUniqueID === `BHR-RC-${d.ev.id}-PREVIEW`, b.type.sUniqueID)
  check('no sCurrency / no sBasedOnDocID anywhere', !JSON.stringify(b).includes('sCurrency') && !JSON.stringify(b).includes('sBasedOnDocID'))
  check('client = { sPaperlessID } only', JSON.stringify(b.client) === JSON.stringify({ sPaperlessID: 'r45fakeid0' }), JSON.stringify(b.client))
  check('item = same line as the bill (30%)', b.items.length === 1 && b.items[0].sProductName === 'גיוס · משרה R45001 · מועמד C45001 · 30%' && b.items[0].dPrice === 600 && b.items[0].dCount === 1 && b.items[0].bVAT0 === false, JSON.stringify(b.items))
  check('payments: transfer ₪600 + ניכוי במקור ₪108, dtDue = payment date', JSON.stringify(b.payments) === JSON.stringify([{ iType: 2, dAmount: 600, dtDue: '2026-12-07T00:00:00' }, { iType: 6, dAmount: 108, dtDue: '2026-12-07T00:00:00' }]), JSON.stringify(b.payments))
  check('no position / candidate name leaves the console', !JSON.stringify(b).includes('סודי'))
  const after = await getEvent(d.ev.id)
  check('preview wrote nothing', JSON.stringify(before) === JSON.stringify(after))
  const busy = mock({ '/api/invoices/create': () => { throw new PErr(5, 'busy', 200) } })
  const rb = await run(busy, { action: 'preview', event_id: d.ev.id, payments: lines() })
  check('iCode 5 → busy message, no retry', rb.json.code === 'paperless_error' && rb.json.iCode === 5 && busy.calls.length === 1, JSON.stringify(rb.json))
  // methods map onto the Paperless payment schema
  const mm = mock({ '/api/invoices/create': { invoices: [{ sURL: 'https://ezradb.s3.eu-west-1.amazonaws.com/preview/y.jpg', sInvoiceNumber: '1' }] } })
  await run(mm, { action: 'preview', event_id: d.ev.id, payments: lines(70800, null, 1, { check_number: '1234', bank: '12', branch: '345', account: '678901' }) })
  await run(mm, { action: 'preview', event_id: d.ev.id, payments: lines(70800, null, 3, { credit_type: 2, card_suffix: '4321' }) })
  await run(mm, { action: 'preview', event_id: d.ev.id, payments: lines(70800, null, 5, { app_type: 1 }) })
  const [p1, p3, p5] = creates(mm).map((c) => c.body.payments[0])
  check("צ'ק → sCheck/sBank/sBranch/sAccount", p1.iType === 1 && p1.sCheck === '1234' && p1.sBank === '12' && p1.sBranch === '345' && p1.sAccount === '678901', JSON.stringify(p1))
  check('אשראי → iCreditType + sCardSuffix', p3.iType === 3 && p3.iCreditType === 2 && p3.sCardSuffix === '4321', JSON.stringify(p3))
  check('אפליקציה → iApp', p5.iType === 5 && p5.iApp === 1, JSON.stringify(p5))
}

console.log('— issue success —')
let issued
{
  const d = await makeInvoicedDeal({ fake: true })
  const num = uniq()
  const m = mock({ '/api/invoices/create': createOk(num) })
  const r = await run(m, { action: 'issue', event_id: d.ev.id, payments: lines() })
  check('issue ok', r.json.ok === true && r.json.receipt_number === String(num), JSON.stringify(r.json))
  const b = creates(m)[0].body
  check('real issue: bIsPreview false, sUniqueID BHR-RC-<id>, notify 1/1', b.type.bIsPreview === false && b.type.sUniqueID === `BHR-RC-${d.ev.id}` && b.type.iNotifyClientByEmail === 1 && b.type.iNotifyClientBySMS === 1)
  const row = await getEvent(d.ev.id)
  check('receipt_number = N, status paid', row.receipt_number === String(num) && row.status === 'paid', `${row.receipt_number} ${row.status}`)
  check('payment_date kept (not replaced by today)', row.payment_date === '2026-12-07', row.payment_date)
  check('receipt date = today (Jerusalem)', row.paperless_receipt_date === todayJ, row.paperless_receipt_date)
  check('status issued + document id', row.paperless_receipt_status === 'issued' && row.paperless_receipt_document_id === 'rdoc' + num)
  check('payment lines stored', row.paperless_receipt_payments?.main?.amount_agorot === 70800 && row.paperless_receipt_payments.withholding_agorot === null, JSON.stringify(row.paperless_receipt_payments))
  check('PDF at receipts/<client>/<N>.pdf', row.paperless_receipt_pdf_path === `receipts/${d.clientId}/${num}.pdf`, row.paperless_receipt_pdf_path)
  const dl = await svc.storage.from('paperless-invoices').download(row.paperless_receipt_pdf_path)
  check('PDF object stored', !dl.error && (await dl.data.arrayBuffer()).byteLength === PDF.length)
  check('bill untouched (invoice_number / invoice_sent)', row.invoice_number === d.invoice && row.invoice_sent === d.ev.invoice_sent)
  check('bill not yet marked closed', row.paperless_bill_closed_manually_at === null)
  check('one create + one download only', m.calls.length === 2, JSON.stringify(m.calls.map((c) => c.path)))
  issued = { ...d, num, row }

  const again = mock({ '/api/invoices/create': createOk(num + 1) })
  const r2 = await run(again, { action: 'issue', event_id: d.ev.id, payments: lines() })
  check('second issue refused (has_receipt), no Paperless call', r2.json.ok === false && again.calls.length === 0, JSON.stringify(r2.json))
  const del = await adm.client.from('billing_events').delete().eq('id', d.ev.id).select('id')
  check('an event with a receipt cannot be deleted', !!del.error && /paperless_receipt_locked/.test(del.error.message), JSON.stringify(del))
  const am = await adm.client.from('billing_events').update({ amount: 999 }).eq('id', d.ev.id).select('id')
  check('an event with a receipt cannot be re-amounted', !!am.error && /paperless_receipt_locked/.test(am.error.message), JSON.stringify(am))
  const gw = await adm.client.from('billing_events').update({ paperless_receipt_status: null }).eq('id', d.ev.id).select('id')
  check('receipt columns are server-only for a browser admin', !!gw.error, JSON.stringify(gw))
}

console.log('— concurrent double click: exactly one Paperless issue —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const num = uniq()
  const m = mock({ '/api/invoices/create': async () => { await new Promise((r) => setTimeout(r, 400)); return createOk(num) } })
  const [a, b] = await Promise.all([run(m, { action: 'issue', event_id: d.ev.id, payments: lines() }), run(m, { action: 'issue', event_id: d.ev.id, payments: lines() })])
  check('one ok, one busy', [a, b].filter((x) => x.json.ok).length === 1 && [a, b].some((x) => x.json.code === 'busy'), JSON.stringify([a.json, b.json]))
  check('exactly ONE create call', creates(m).length === 1)
}

console.log('— definite refusal → failed (re-issue allowed) —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const m = mock({ '/api/invoices/create': () => { throw new PErr(10, 'payment', 200, 'סכום תשלום לא תקין') } })
  const r = await run(m, { action: 'issue', event_id: d.ev.id, payments: lines() })
  check('iCode 10 → paperless_error', r.json.code === 'paperless_error' && r.json.iCode === 10, JSON.stringify(r.json))
  const row = await getEvent(d.ev.id)
  check('status failed + error, no receipt', row.paperless_receipt_status === 'failed' && !!row.paperless_receipt_error && row.receipt_number === null)
  const ok2 = mock({ '/api/invoices/create': createOk(uniq()) })
  check('failed → a new claim + issue works', (await run(ok2, { action: 'issue', event_id: d.ev.id, payments: lines() })).json.ok === true)
}

console.log('— unknown (timeout / no number) blocks everything; reconcile —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const m = mock({ '/api/invoices/create': () => { throw new PErr(null, 'timeout') } })
  const r = await run(m, { action: 'issue', event_id: d.ev.id, payments: lines() })
  check('timeout → unknown', r.json.code === 'unknown', JSON.stringify(r.json))
  check('row unknown', (await getEvent(d.ev.id)).paperless_receipt_status === 'unknown')
  const z = mock({ '/api/invoices/create': createOk(1) })
  check('unknown blocks preview', (await run(z, { action: 'preview', event_id: d.ev.id, payments: lines() })).json.code === 'unknown')
  check('unknown blocks issue', (await run(z, { action: 'issue', event_id: d.ev.id, payments: lines() })).json.code === 'unknown')
  check('no Paperless call while unknown', z.calls.length === 0)
  const del = await adm.client.from('billing_events').delete().eq('id', d.ev.id).select('id')
  check('unknown event cannot be deleted', !!del.error)

  const nn = await makeInvoicedDeal({ fake: true })
  const mn = mock({ '/api/invoices/create': { invoices: [{ sURL: S3 }] } })
  check('no number in response → unknown', (await run(mn, { action: 'issue', event_id: nn.ev.id, payments: lines() })).json.code === 'unknown')

  // reconcile: ONE search; InvoiceReceipts of the client, same amount, number not used elsewhere
  const used = issued.num
  const docs = (list) => ({ documents: list })
  const doc = (num, amount, type = 'InvoiceReceipt', items) => ({ sDocumentID: 'sd' + num, dt: todayJ + 'T10:00:00', sDocNumber: String(num), sURL: S3, iAmount100: amount, iVAT100: Math.round(amount * 0.18), sInvoiceType: type, ...(items ? { aItems: items } : {}) })
  const one = uniq()
  const ms = mock({ '/api/documents/search': docs([doc(one, 60000), doc(one + 1, 60000, 'Bill'), doc(one + 2, 50000), doc(used, 60000), doc(one + 3, 60000, 'InvoiceReceipt', [{ sDesc: 'גיוס · משרה X · מועמד Y · 70%' }])]) })
  const rs = await run(ms, { action: 'reconcile', event_id: d.ev.id })
  check('search: exactly ONE Paperless call', ms.calls.length === 1)
  const sb = ms.calls[0].body
  check('search body: client + window ±1 day', sb.sClientID === 'r45fakeid0' && sb.dtStart.slice(0, 10) < todayJ && sb.dtEnd.slice(0, 10) > todayJ, JSON.stringify(sb))
  check('one match: InvoiceReceipt, same amount, unused number, matching item', rs.json.ok && rs.json.matches.length === 1 && rs.json.matches[0].number === String(one), JSON.stringify(rs.json.matches))
  const msev = mock({ '/api/documents/search': docs([doc(one + 10, 60000), doc(one + 11, 60000)]) })
  check('several matches listed for Oren to pick', (await run(msev, { action: 'reconcile', event_id: d.ev.id })).json.matches.length === 2)
  const mnone = mock({ '/api/documents/search': docs([]) })
  const rnone = await run(mnone, { action: 'reconcile', event_id: d.ev.id })
  check('no match → warning', rnone.json.matches.length === 0 && /ודא בפייפרלס/.test(rnone.json.warning))
  const mc = mock()
  check('confirm refuses a number already on another event', (await run(mc, { action: 'reconcile', event_id: d.ev.id, resolution: 'confirm', number: String(used), amount_agorot: 60000 })).json.code === 'number_used')
  check('confirm refuses a wrong amount', (await run(mc, { action: 'reconcile', event_id: d.ev.id, resolution: 'confirm', number: String(one), amount_agorot: 1 })).json.code === 'amount_mismatch')
  const rc = await run(mc, { action: 'reconcile', event_id: d.ev.id, resolution: 'confirm', number: String(one), document_id: 'sd' + one, amount_agorot: 60000, doc_date: todayJ, url: S3 })
  check('confirm → issued with that number, NO second Paperless search', rc.json.ok && mc.calls.filter((c) => c.path !== 'DOWNLOAD').length === 0, JSON.stringify(rc.json))
  const rr = await getEvent(d.ev.id)
  check('confirmed row: receipt number, paid, payment date kept, PDF stored', rr.receipt_number === String(one) && rr.status === 'paid' && rr.payment_date === '2026-12-07' && rr.paperless_receipt_pdf_path === `receipts/${d.clientId}/${one}.pdf`)

  const f = await makeInvoicedDeal({ fake: true })
  await run(mock({ '/api/invoices/create': () => { throw new PErr(null, 'net') } }), { action: 'issue', event_id: f.ev.id, payments: lines() })
  const rf = await run(mock(), { action: 'reconcile', event_id: f.ev.id, resolution: 'failed' })
  check('"לא הופק מסמך" → failed + warning', rf.json.ok && (await getEvent(f.ev.id)).paperless_receipt_status === 'failed' && /ודא בפייפרלס/.test(rf.json.warning))
  check('reconcile refused on a non-unknown row', (await run(mock(), { action: 'reconcile', event_id: f.ev.id })).json.code === 'not_reconcilable')
}

console.log('— fetch_pdf for an issued receipt without a stored PDF —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const num = uniq()
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: String(num), sDocumentID: 'x' }] }, '/api/documents/search': { documents: [] } })
  const r = await run(m, { action: 'issue', event_id: d.ev.id, payments: lines() })
  check('issued without PDF → number written, pdf_message', r.json.ok && r.json.pdf_path === null && !!r.json.pdf_message, JSON.stringify(r.json))
  const mf = mock({ '/api/documents/search': { documents: [{ sDocNumber: String(num), sURL: S3, sInvoiceType: 'InvoiceReceipt' }] } })
  const rf = await run(mf, { action: 'fetch_pdf', event_id: d.ev.id })
  check('fetch_pdf → ONE search + stored', rf.json.ok && rf.json.pdf_path === `receipts/${d.clientId}/${num}.pdf` && mf.calls.filter((c) => c.path !== 'DOWNLOAD').length === 1, JSON.stringify(rf.json))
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

console.log('— release ("בטל הפקה") —')
{
  const m = mock()
  check('release needs confirmed:true', (await run(m, { action: 'release', event_id: issued.ev.id })).json.code === 'not_confirmed')
  await adm.client.rpc('bhr_set_bill_closed_manually', { p_event_id: issued.ev.id, p_closed: true })
  const r = await run(m, { action: 'release', event_id: issued.ev.id, confirmed: true })
  check('release ok + PDF moved to released/receipts/', r.json.ok && String(r.json.pdf_moved_to).startsWith(`released/receipts/${issued.clientId}/${issued.num}-`), JSON.stringify(r.json))
  const row = await getEvent(issued.ev.id)
  check('receipt + every receipt column cleared, bill-closed cleared', row.receipt_number === null && row.paperless_receipt_status === null && row.paperless_receipt_pdf_path === null && row.paperless_receipt_payments === null && row.paperless_bill_closed_manually_at === null)
  check('payment date KEPT, status back to billed, invoice untouched', row.payment_date === '2026-12-07' && row.status === 'billed' && row.invoice_number === issued.invoice, `${row.payment_date} ${row.status}`)
  // storage.objects, not a download (a download can be answered from a cache right after the move)
  const objs = (await sql(`select name from storage.objects where bucket_id = 'paperless-invoices' and name like '%receipts/${issued.clientId}/${issued.num}%'`)).body.map((o) => o.name)
  check('old PDF path is gone (moved, not deleted)', objs.length === 1 && objs[0].startsWith('released/'), JSON.stringify(objs))
  check('nothing to release now', (await run(m, { action: 'release', event_id: issued.ev.id, confirmed: true })).json.code === 'nothing')
  check('no Paperless call during release', m.calls.length === 0)
  const { data: audit } = await svc.from('audit_log').select('actor_id, changes').eq('row_id', issued.ev.id).order('id', { ascending: false }).limit(1)
  check('audit names the admin for the release', audit?.[0]?.actor_id === adm.id && audit[0].changes?.receipt_number?.new === null, JSON.stringify(audit?.[0]?.changes?.receipt_number))
  const re = await run(mock({ '/api/invoices/create': createOk(uniq()) }), { action: 'issue', event_id: issued.ev.id, payments: lines() })
  check('after release the row can be issued again', re.json.ok === true, JSON.stringify(re.json))
}

console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
