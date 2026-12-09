// Repair 61 QA harness: the REAL paperless-receipt handler.ts (bundled by rolldown) against the REAL database with a MOCK
// Paperless (test wiring only). The console never issues a חשבונית מס/קבלה: issue/preview/reconcile are refused; the receipt
// made in Paperless as a "מסמך המשך" is LINKED (link_search → link_confirm). [TEST-R56] seed data only (scripts/r56/seed.mjs).
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, signIn, makeDeal, makeInvoicedDeal, getEvent } from '../r56/lib.mjs'
import { FAKE_SID, S3, SIGN_KEY, rdoc, linkReceipt } from './link.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r61-entry.ts`, [
  `export { handle } from '${root}/supabase/functions/paperless-receipt/handler.ts'`,
  `export { PaperlessError } from '${root}/supabase/functions/paperless-receipt/lib/paperless.ts'`,
  `export { rankLinkCandidates, preselectCandidate, linkEligibility, continuationSteps, MSG_NO_NEW_RECEIPT, MSG_RECEIPT_ISSUE_DISABLED, billNotClosed } from '${root}/supabase/functions/paperless-receipt/lib/paperlessReceipt.ts'`,
].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r61-entry.ts" --format esm --platform node -o "${tmp}/r61-handler.bundle.mjs"`, { stdio: 'pipe' })
const L = await import(pathToFileURL(`${tmp}/r61-handler.bundle.mjs`).href + '?t=' + Date.now())
const { handle: H, PaperlessError: PErr } = L

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 6, 1, 1])
const MSG_BUSY = 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות'
const DISABLED = 'חשבונית מס/קבלה מופקת רק כמסמך המשך בפייפרלס'
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const todayJ = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const addDays = (iso, k) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10) }
const ALL_CALLS = [] // every mocked Paperless call of the whole run → must contain NO invoices/create

function mock(handlers = {}) {
  const calls = []
  return {
    calls,
    put: async (path, body) => {
      const c = { path, body: JSON.parse(JSON.stringify(body)) }
      calls.push(c); ALL_CALLS.push(c)
      const h = handlers[path]
      if (!h) throw new Error('mock: unexpected call ' + path)
      return typeof h === 'function' ? await h(body) : h
    },
    download: async (u) => { calls.push({ path: 'DOWNLOAD', body: { u } }); return PDF },
  }
}
const adm = await signIn('admin')
const deps = (m, now = () => new Date(), userClient = adm.client) => ({ userClient, admin: svc, put: m.put, download: m.download, now, signKey: SIGN_KEY })
const run = (m, body, userId = adm.id, d = deps(m)) => H(body, userId, d)
const uniq = () => String(31000 + Math.floor(Math.random() * 60000))
// ₪600 before VAT → ₪708 incl. VAT (70,800 agorot) on the default 30% split of makeInvoicedDeal
const exactDoc = (num, o = {}) => rdoc(num, { amount: 60000, vat: 10800, ...o })
const puts = (m) => m.calls.filter((c) => c.path !== 'DOWNLOAD')

console.log('— roles: 403 for מנהלה and recruiter —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const m = mock()
  for (const role of ['administration', 'recruiter']) {
    const u = await signIn(role)
    for (const action of ['link_search', 'link_confirm', 'issue', 'preview', 'reconcile']) {
      const r = await run(m, { action, event_id: d.ev.id, token: 'x.y' }, u.id, deps(m, () => new Date(), u.client))
      check(`${role} ${action} → 403`, r.status === 403, JSON.stringify(r))
    }
  }
  check('no Paperless call', m.calls.length === 0)
}

console.log('— the API issue path is refused server-side —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const before = await getEvent(d.ev.id)
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: '1', sURL: S3 }] }, '/api/documents/search': { documents: [] } })
  for (const action of ['preview', 'issue', 'reconcile']) {
    const r = await run(m, { action, event_id: d.ev.id, payments: { main: { method: 2, amount_agorot: 70800 }, withholding_agorot: null } })
    check(`${action} → {ok:false, code:'receipt_issue_disabled'} + the Hebrew text`, r.status === 200 && r.json.ok === false && r.json.code === 'receipt_issue_disabled' && r.json.error === DISABLED, JSON.stringify(r.json))
  }
  check('refused even for an event with no event_id', (await run(m, { action: 'issue' })).json.code === 'receipt_issue_disabled')
  check('no Paperless call, no claim, row untouched', m.calls.length === 0 && JSON.stringify(await getEvent(d.ev.id)) === JSON.stringify(before))
}

console.log('— link_search: exact match, filters, ONE call —')
let linked
{
  const d = await makeInvoicedDeal({ fake: true })
  const num = uniq(), used = '30125'
  const billItem = [{ sProductID: 'prodBILL', sDesc: 'גיוס' }]
  const docs = [
    exactDoc(num, { items: billItem, tax: '20261209004433779343287640' }),
    exactDoc(String(Number(num) + 1), { sid: 'otherCard01' }), // another card — Paperless ignores sClientID
    rdoc(d.invoice, { type: 'Bill', amount: 60000, vat: 10800, closed: true, items: billItem, docId: 'billDoc1' }),
    exactDoc(used), // already linked to the real 10172 event
    rdoc(String(Number(num) + 2), { type: 'Refund', amount: -60000 }),
    { sDocumentID: 'exp1', dt: '2026-12-08T00:00:00', sDocNumber: '777', sURL: S3 }, // expense document (no client)
  ]
  const m = mock({ '/api/documents/search': { documents: docs } })
  const s = await run(m, { action: 'link_search', event_id: d.ev.id })
  check('search ok', s.json.ok === true, JSON.stringify(s.json))
  check('exactly ONE Paperless call', puts(m).length === 1 && m.calls.length === 1)
  const b = m.calls[0].body
  check('search body: client card + bill date − 1 … today + 1 + aInvoiceTypes [2]', b.sClientID === FAKE_SID && b.dtStart === '2026-11-30T00:00:00' && b.dtEnd === addDays(todayJ, 1) + 'T23:59:59' && JSON.stringify(b.aInvoiceTypes) === '[2]', JSON.stringify(b))
  check('only this card’s unused InvoiceReceipts (other card, Bill, used 30125, Refund, expense filtered)', s.json.candidates.length === 1 && s.json.candidates[0].number === num, JSON.stringify(s.json.candidates.map((c) => c.number)))
  const c = s.json.candidates[0]
  check('candidate: date, ₪708 incl. VAT, allocation, exact, made from the bill', c.date === '2026-12-08' && c.total_agorot === 70800 && c.tax_confirm === '20261209004433779343287640' && c.exact === true && c.from_bill === true && c.has_pdf === true, JSON.stringify(c))
  check('one clear match → preselected', s.json.preselect === num)
  check('bill bClosed = true and its document id read from the same search', s.json.bill_closed === true && s.json.bill_document_id === 'billDoc1')
  check('no URL / key in the response (opaque token only)', !JSON.stringify(s.json).includes('amazonaws') && typeof c.token === 'string')
  check('search wrote nothing', JSON.stringify(await getEvent(d.ev.id)) === JSON.stringify(d.ev))

  const mc = mock()
  const r = await run(mc, { action: 'link_confirm', event_id: d.ev.id, token: c.token })
  check('"זה המסמך" → ok', r.json.ok === true && r.json.linked === true && r.json.receipt_number === num, JSON.stringify(r.json))
  check('confirm makes NO Paperless call (only the S3 PDF download)', puts(mc).length === 0 && mc.calls.length === 1 && mc.calls[0].body.u === S3)
  const row = await getEvent(d.ev.id)
  check('receipt number + status paid (buildBillingEventPatch)', row.receipt_number === num && row.status === 'paid', `${row.receipt_number} ${row.status}`)
  check('payment date entered is KEPT', row.payment_date === '2026-12-07', row.payment_date)
  check('receipt document date = the Paperless date', row.paperless_receipt_date === '2026-12-08', row.paperless_receipt_date)
  check('status issued + document id + allocation stored, no payment lines', row.paperless_receipt_status === 'issued' && row.paperless_receipt_document_id === 'rd' + num && row.paperless_receipt_tax_confirm === '20261209004433779343287640' && row.paperless_receipt_payments === null)
  check('PDF stored at receipts/<client>/<N>.pdf', row.paperless_receipt_pdf_path === `receipts/${d.clientId}/${num}.pdf`, row.paperless_receipt_pdf_path)
  const dl = await svc.storage.from('paperless-invoices').download(row.paperless_receipt_pdf_path)
  check('PDF object stored', !dl.error && (await dl.data.arrayBuffer()).byteLength === PDF.length)
  check('bill closed in Paperless → console bill-closed marker set → no amber marker', !!row.paperless_bill_closed_manually_at && L.billNotClosed(row) === false && r.json.bill_closed === true)
  check('bill untouched (invoice number / sent)', row.invoice_number === d.invoice && row.invoice_sent === d.ev.invoice_sent)
  check('send flow available (issued + stored PDF — the condition of "שלח ללקוח")', row.paperless_receipt_status === 'issued' && !!row.paperless_receipt_pdf_path)
  check('amount match → no mismatch flag; allocation present → not missing', r.json.amount_mismatch === false && r.json.allocation_missing === false)
  const { data: audit } = await svc.from('audit_log').select('changes').eq('row_id', d.ev.id).order('id', { ascending: false }).limit(3)
  check('audit log records the link (receipt_number old → new)', (audit ?? []).some((a) => a.changes?.receipt_number?.new === num), JSON.stringify(audit))
  linked = { ...d, num, token: c.token }

  const r2 = await run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: c.token })
  check('second confirm (double click) → refused has_receipt', r2.json.ok === false && r2.json.code === 'has_receipt', JSON.stringify(r2.json))
  const ms = mock({ '/api/documents/search': { documents: docs } })
  const s2 = await run(ms, { action: 'link_search', event_id: d.ev.id })
  check('an event that already has a receipt → link_search refused, NO Paperless call', s2.json.ok === false && s2.json.code === 'has_receipt' && ms.calls.length === 0, JSON.stringify(s2.json))
}

console.log('— several candidates / different amount / none / iCode 5 —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const a = uniq(), b2 = String(Number(a) + 3), c3 = String(Number(a) + 5)
  const m = mock({ '/api/documents/search': { documents: [exactDoc(a, { dt: '2026-12-05' }), exactDoc(b2, { dt: '2026-12-08' }), rdoc(c3, { amount: 50000, vat: 9000 })] } })
  const s = await run(m, { action: 'link_search', event_id: d.ev.id })
  const nums = s.json.candidates.map((x) => `${x.number}:${x.exact}`)
  check('two exact matches → both listed (newest first), no preselect', s.json.candidates.length === 3 && s.json.candidates[0].number === b2 && s.json.candidates[1].number === a && s.json.preselect === null, JSON.stringify(nums))
  check('different amount listed after them with exact=false ("סכום שונה")', s.json.candidates[2].number === c3 && s.json.candidates[2].exact === false && s.json.candidates[2].total_agorot === 59000)
  check('bill not in the result → bill_closed null', s.json.bill_closed === null)
  // confirm the different-amount document: allowed (Oren chose it), flagged
  const r = await run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: s.json.candidates[2].token })
  check('linking a different amount works and is flagged amount_mismatch', r.json.ok === true && r.json.amount_mismatch === true, JSON.stringify(r.json))
  const row = await getEvent(d.ev.id)
  check('bill not shown closed → marker stays (amber "לסגור בפייפרלס")', row.paperless_bill_closed_manually_at === null && L.billNotClosed(row) === true && r.json.bill_closed === null)

  const e = await makeInvoicedDeal({ fake: true })
  const none = await run(mock({ '/api/documents/search': { documents: [rdoc(uniq(), { sid: 'otherCard01' })] } }), { action: 'link_search', event_id: e.ev.id })
  check('none (only another card’s documents) → the Hebrew "לא נמצאה…" message', none.json.ok === true && none.json.candidates.length === 0 && none.json.message === L.MSG_NO_NEW_RECEIPT, JSON.stringify(none.json))
  check('  the message text', L.MSG_NO_NEW_RECEIPT === 'לא נמצאה חשבונית מס/קבלה חדשה בפייפרלס ללקוח הזה — ודא שהפקת מסמך המשך ונסה שוב בעוד כמה דקות')
  const busyM = mock({ '/api/documents/search': () => { throw new PErr(5, MSG_BUSY, 400, 'x') } })
  const busy = await run(busyM, { action: 'link_search', event_id: e.ev.id })
  check('iCode 5 → the existing busy message, no retry, nothing written', busy.json.ok === false && busy.json.iCode === 5 && busy.json.error === MSG_BUSY && busyM.calls.length === 1 && JSON.stringify(await getEvent(e.ev.id)) === JSON.stringify(e.ev), JSON.stringify(busy.json))
  // bill open: the Bill row without bClosed
  const o = await makeInvoicedDeal({ fake: true })
  const on = uniq()
  const lo = await linkReceipt(run, mock, o.ev.id, exactDoc(on), [rdoc(o.invoice, { type: 'Bill', amount: 60000 })])
  check('bill OPEN in the search → bill_closed false, marker stays', lo.s.json.bill_closed === false && lo.c.json.ok === true && lo.c.json.bill_closed === false && (await getEvent(o.ev.id)).paperless_bill_closed_manually_at === null)
}

console.log('— validation on confirm: used number, wrong card, other event, forged, expired, bad URL —')
{
  const d = await makeInvoicedDeal({ fake: true })
  const num = uniq()
  const s = await run(mock({ '/api/documents/search': { documents: [exactDoc(num)] } }), { action: 'link_search', event_id: d.ev.id })
  const tok = s.json.candidates[0].token
  // the same number gets linked to ANOTHER event first
  const other = await makeInvoicedDeal({ fake: true })
  const lo = await linkReceipt(run, mock, other.ev.id, exactDoc(num))
  check('setup: number linked to another event', lo.c?.json.ok === true)
  const r1 = await run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: tok })
  check('number already linked elsewhere → number_used', r1.json.ok === false && r1.json.code === 'number_used', JSON.stringify(r1.json))
  const s2 = await run(mock({ '/api/documents/search': { documents: [exactDoc(num)] } }), { action: 'link_search', event_id: d.ev.id })
  check('  and the search no longer offers it', s2.json.candidates.length === 0)

  const n2 = uniq()
  const s3 = await run(mock({ '/api/documents/search': { documents: [exactDoc(n2)] } }), { action: 'link_search', event_id: d.ev.id })
  const tok2 = s3.json.candidates[0].token
  const x = await makeInvoicedDeal({ fake: true })
  const r2 = await run(mock(), { action: 'link_confirm', event_id: x.ev.id, token: tok2 })
  check('token of another event → refused', r2.json.ok === false && r2.json.code === 'bad_token', JSON.stringify(r2.json))
  const [body, sig] = tok2.split('.')
  const forgedBody = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), n: '99999' })).toString('base64url')
  const r3 = await run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: forgedBody + '.' + sig })
  check('tampered token (number changed) → bad_token', r3.json.code === 'bad_token', JSON.stringify(r3.json))
  check('garbage token → bad_token', (await run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: 'abc' })).json.code === 'bad_token')
  const later = () => new Date(Date.now() + 3 * 3600 * 1000)
  const r4 = await run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: tok2 }, adm.id, deps(mock(), later))
  check('token older than 2 h (S3 URL expired) → expired', r4.json.code === 'expired', JSON.stringify(r4.json))
  // wrong client card: the event's client is re-linked to another card after the search
  const w = await makeInvoicedDeal({}) // the קסטרו-card TEST client (ow2rm6a9yg)
  const wn = uniq()
  const sw = await run(mock({ '/api/documents/search': { documents: [exactDoc(wn, { sid: 'ow2rm6a9yg' }), exactDoc(String(Number(wn) + 1))] } }), { action: 'link_search', event_id: w.ev.id })
  check('search on another card shows only that card’s receipt', sw.json.candidates.length === 1 && sw.json.candidates[0].number === wn, JSON.stringify(sw.json.candidates?.map((c) => c.number)))
  const fakeTok = s3.json.candidates[0].token // signed for the r45fakeid0 card + event d
  const r5 = await run(mock(), { action: 'link_confirm', event_id: w.ev.id, token: fakeTok })
  check('a token for another card/event is never accepted', r5.json.ok === false, JSON.stringify(r5.json))
  const { data: cl } = await svc.from('transactions').select('client_id').eq('id', d.dealId).single()
  await svc.from('clients').update({ paperless_client_id: 'ow2rm6a9yg' }).eq('id', cl.client_id)
  const r6 = await run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: tok2 })
  await svc.from('clients').update({ paperless_client_id: FAKE_SID }).eq('id', cl.client_id)
  check('wrong client card (card changed after the search) → wrong_client', r6.json.code === 'wrong_client', JSON.stringify(r6.json))
  // a candidate without an S3 URL
  const n3 = uniq()
  const s4 = await run(mock({ '/api/documents/search': { documents: [exactDoc(n3, { url: 'https://evil.example.com/x.pdf' })] } }), { action: 'link_search', event_id: d.ev.id })
  check('non-S3 PDF link → candidate shown with has_pdf=false', s4.json.candidates[0]?.has_pdf === false)
  const r7 = await run(mock(), { action: 'link_confirm', event_id: d.ev.id, token: s4.json.candidates[0].token })
  check('  confirm refused: bad_pdf_url', r7.json.code === 'bad_pdf_url', JSON.stringify(r7.json))
  check('row still without a receipt after every refusal', (await getEvent(d.ev.id)).receipt_number === null)
}

console.log('— eligibility: no payment date, legacy unknown, non-גיוס, unlinked, cancelled, no bill —')
{
  const d = await makeInvoicedDeal({ fake: true, paymentDate: null })
  const num = uniq()
  const l = await linkReceipt(run, mock, d.ev.id, exactDoc(num, { dt: '2026-12-08' }))
  const row = await getEvent(d.ev.id)
  check('no payment date → linked; payment date = the document date', l.c?.json.ok === true && row.payment_date === '2026-12-08' && row.status === 'paid', `${row.payment_date} ${row.status}`)
  const u = await makeInvoicedDeal({ fake: true })
  await svc.from('billing_events').update({ paperless_receipt_status: 'unknown', paperless_receipt_started_at: new Date().toISOString() }).eq('id', u.ev.id)
  const lu = await linkReceipt(run, mock, u.ev.id, exactDoc(uniq()))
  check('legacy API status "unknown" → can be linked', lu.c?.json.ok === true && (await getEvent(u.ev.id)).paperless_receipt_status === 'issued', JSON.stringify(lu.s.json))
  const h = await makeInvoicedDeal({ fake: true, service: 'הדרכה' })
  const lh = await linkReceipt(run, mock, h.ev.id, exactDoc(uniq()))
  check('non-גיוס (הדרכה) can be linked (the receipt is made in Paperless)', lh.c?.json.ok === true, JSON.stringify(lh.s.json))
  for (const [name, o, code] of [['unlinked client', { linked: false }, 'unlinked'], ['unapproved deal', { approved: false }, 'unapproved'], ['future payment date', { paymentDate: '2099-01-01' }, 'future_payment_date']]) {
    const e = await makeInvoicedDeal({ fake: true, ...o })
    const m = mock()
    const r = await run(m, { action: 'link_search', event_id: e.ev.id })
    check(`refused: ${name} → ${code}, no call`, r.json.code === code && m.calls.length === 0, JSON.stringify(r.json))
  }
  const nb = await makeDeal({ fake: true })
  const mb = mock()
  const rb = await run(mb, { action: 'link_search', event_id: nb.events[1].id })
  check('no חשבון עסקה → "יש להפיק חשבון עסקה תחילה", no call', rb.json.error === 'יש להפיק חשבון עסקה תחילה' && mb.calls.length === 0)
  const cx = await makeInvoicedDeal({ fake: true })
  await svc.from('billing_events').update({ status: 'cancelled' }).eq('id', cx.ev.id)
  check('cancelled → refused', (await run(mock(), { action: 'link_search', event_id: cx.ev.id })).json.code === 'cancelled')
}

console.log('— allocation empty above ₪5,000 → warning + refresh still works —')
{
  const d = await makeInvoicedDeal({ fake: true, events: [{ amount: 12600, status: 'to_bill' }], eventIndex: 0 })
  const num = uniq()
  const l = await linkReceipt(run, mock, d.ev.id, rdoc(num, { amount: 1260000, vat: 226800 }))
  check('linked ₪12,600 without sTaxConfirm → allocation_missing (R2 warning)', l.c?.json.ok === true && l.c.json.allocation_missing === true && l.c.json.tax_confirm === null, JSON.stringify(l.c?.json))
  const TAX = '20261209120000000343000001'
  const m = mock({ '/api/documents/search': { documents: [rdoc(num, { amount: 1260000, vat: 226800, tax: TAX }), rdoc(num, { sid: 'otherCard01', tax: '1' })] } })
  const r = await run(m, { action: 'refresh_allocation', event_id: d.ev.id })
  check('"רענן מספר הקצאה" on a linked receipt → value stored (this card only)', r.json.ok === true && (await getEvent(d.ev.id)).paperless_receipt_tax_confirm === TAX, JSON.stringify(r.json))
  const fb = mock({ '/api/documents/search': { documents: [rdoc(num, { sid: 'otherCard01', tax: TAX })] } })
  const d2 = await makeInvoicedDeal({ fake: true, events: [{ amount: 12600, status: 'to_bill' }], eventIndex: 0 })
  const l2 = await linkReceipt(run, mock, d2.ev.id, rdoc(uniq(), { amount: 1260000, vat: 226800 }))
  const r2 = await run(fb, { action: 'refresh_allocation', event_id: d2.ev.id })
  check('refresh ignores another card’s document with the same number', l2.c?.json.ok === true && r2.json.ok === false && r2.json.code === 'not_found_in_paperless', JSON.stringify(r2.json))
}

console.log('— release ("בטל קישור") after a link —')
{
  const m = mock()
  const r = await run(m, { action: 'release', event_id: linked.ev.id, confirmed: true })
  const row = await getEvent(linked.ev.id)
  check('release ok, receipt cleared, payment date kept, back to billed, PDF moved', r.json.ok && row.receipt_number === null && row.paperless_receipt_status === null && row.payment_date === '2026-12-07' && row.status === 'billed' && String(r.json.pdf_moved_to).startsWith('released/receipts/'), JSON.stringify(r.json))
  check('bill-closed marker cleared with it', row.paperless_bill_closed_manually_at === null)
  const again = await linkReceipt(run, mock, linked.ev.id, exactDoc(linked.num))
  check('after release the same receipt can be linked again', again.c?.json.ok === true, JSON.stringify(again.s.json))
}

console.log('— pure rules —')
{
  check('continuation steps', JSON.stringify(L.continuationSteps('10172')) === JSON.stringify(['פתח את חשבון העסקה 10172 בפייפרלס', "תפריט הפעולות ← 'מסמך המשך' ← חשבונית מס/קבלה", 'הזן את פרטי התשלום (סכום כולל מע"מ, תאריך, אמצעי) והפק', "חזור לכאן ולחץ 'קשר חשבונית מס/קבלה'"]))
  check('MSG_RECEIPT_ISSUE_DISABLED text', L.MSG_RECEIPT_ISSUE_DISABLED === DISABLED)
}

check('NO invoices/create call in the whole run', ALL_CALLS.every((c) => c.path !== '/api/invoices/create'), JSON.stringify(ALL_CALLS.filter((c) => c.path === '/api/invoices/create')))
console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
