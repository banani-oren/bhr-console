// Repair 45 QA harness: runs the REAL handler.ts (bundled by rolldown) against the REAL database with a MOCK Paperless.
// The mock exists only here (test wiring) — the deployed function can never reach it. Real Paperless is never called.
import { svc, signIn, makeDeal, getEvent } from './lib.mjs'
import { loadHandler, loadBill } from './bundle.mjs'

const { handle: H, PaperlessError: PErr } = await loadHandler()
const { buildBillPayload } = await loadBill()

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 1, 2, 3, 4, 5])
const S3 = 'https://ezradb.s3.eu-west-1.amazonaws.com/documents/2612/x.pdf'
let fails = 0
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const todayJ = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())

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
const depsFor = (m, userClient = adm.client) => ({ userClient, admin: svc, put: m.put, download: m.download, now: () => new Date() })
const run = (m, body, userId = adm.id, userClient) => H(body, userId, depsFor(m, userClient))
const createOk = (n) => ({ invoices: [{ sInvoiceNumber: String(n), sDocumentID: 'doc' + n, sURL: S3 }] })
const creates = (m) => m.calls.filter((c) => c.path === '/api/invoices/create')
const timeout = () => { throw new PErr(null, 'timeout') }

console.log('— D2 eligibility (server re-check) —')
{
  const m = mock()
  const cases = [
    ['unlinked client', { linked: false }, 'unlinked'],
    ['missing position number', { positionNumber: '' }, 'missing_numbers'],
    ['missing candidate number', { candidateNumber: null }, 'missing_numbers'],
    ['non-גיוס (הדרכה)', { service: 'הדרכה' }, 'not_giyus'],
    ['unapproved deal', { approved: false }, 'unapproved'],
  ]
  for (const [name, o, code] of cases) {
    const d = await makeDeal(o)
    const r = await run(m, { action: 'issue', event_id: d.events[1].id })
    check(`issue rejected: ${name} → ${code}`, r.json.ok === false && r.json.code === code, JSON.stringify(r.json))
    check(`  no claim / no status change (${name})`, (await getEvent(d.events[1].id)).paperless_issue_status === null)
  }
  const d0 = await makeDeal({ events: [{ amount: 0, status: 'pending' }] })
  check('amount 0 → bad_amount', (await run(m, { action: 'issue', event_id: d0.events[0].id })).json.code === 'bad_amount')
  const dc = await makeDeal({ events: [{ amount: 500, status: 'cancelled' }] })
  check('cancelled → cancelled', (await run(m, { action: 'issue', event_id: dc.events[0].id })).json.code === 'cancelled')
  const di = await makeDeal({ events: [{ amount: 500, status: 'billed' }] })
  await svc.from('billing_events').update({ invoice_number: '777' }).eq('id', di.events[0].id)
  check('already invoiced → has_invoice', (await run(m, { action: 'issue', event_id: di.events[0].id })).json.code === 'has_invoice')
  check('mock never called for any rejected issue', m.calls.length === 0, JSON.stringify(m.calls))
}

console.log('— roles: server returns 403 to מנהלה and recruiter —')
{
  const m = mock()
  const d = await makeDeal()
  for (const role of ['administration', 'recruiter']) {
    const u = await signIn(role)
    const r = await run(m, { action: 'issue', event_id: d.events[1].id }, u.id, u.client)
    check(`${role} → 403`, r.status === 403, JSON.stringify(r))
  }
  check('no claim happened, no Paperless call', (await getEvent(d.events[1].id)).paperless_issue_status === null && m.calls.length === 0)
}

console.log('— D3/D5 issue success (mock) —')
{
  const d = await makeDeal()
  const m = mock({ '/api/invoices/create': createOk(99001) })
  const ev = d.events[1] // 30% event: ₪600
  const r = await run(m, { action: 'issue', event_id: ev.id })
  check('issue ok', r.json.ok === true && r.json.invoice_number === '99001', JSON.stringify(r.json))
  const row = await getEvent(ev.id)
  check('invoice_number + invoice_date (Jerusalem today)', row.invoice_number === '99001' && row.invoice_date === todayJ, `${row.invoice_number} ${row.invoice_date}`)
  check('status billed (same logic as manual entry)', row.status === 'billed', row.status)
  check('due_date trigger fired (שוטף+30)', !!row.due_date, String(row.due_date))
  check('invoice_sent stays false', row.invoice_sent === false)
  check('paperless_issue_status issued + document id stored', row.paperless_issue_status === 'issued' && row.paperless_document_id === 'doc99001')
  check('pdf path = <client_id>/<number>.pdf', row.paperless_pdf_path === `${d.clientId}/99001.pdf`, row.paperless_pdf_path)
  const dl = await svc.storage.from('paperless-invoices').download(row.paperless_pdf_path)
  check('PDF object exists and has the stored bytes', !dl.error && (await dl.data.arrayBuffer()).byteLength === PDF.length)
  const signed = await adm.client.storage.from('paperless-invoices').createSignedUrl(row.paperless_pdf_path, 60)
  const f = signed.data ? await fetch(signed.data.signedUrl) : null
  check('admin gets a signed URL and can download it', !!f && f.status === 200 && (await f.arrayBuffer()).byteLength === PDF.length, JSON.stringify(signed.error))
  const rec = await signIn('recruiter')
  check('recruiter cannot sign a URL for the PDF', !!(await rec.client.storage.from('paperless-invoices').createSignedUrl(row.paperless_pdf_path, 60)).error)
  const adn = await signIn('administration')
  check('מנהלה cannot sign a URL for the PDF', !!(await adn.client.storage.from('paperless-invoices').createSignedUrl(row.paperless_pdf_path, 60)).error)
  const up = await adm.client.storage.from('paperless-invoices').upload(`${d.clientId}/hack.pdf`, PDF, { contentType: 'application/pdf' })
  check('admin (non-service) cannot WRITE to the bucket', !!up.error, JSON.stringify(up.data))
  check('exactly ONE create call', creates(m).length === 1)
  const t = creates(m)[0].body
  const j = JSON.stringify(t)
  check('payload: iType 0, preview false, notify 1/1, NO sCurrency (iCode 17 otherwise)', t.type.iType === 0 && t.type.bIsPreview === false && t.type.iNotifyClientByEmail === 1 && t.type.iNotifyClientBySMS === 1 && !('sCurrency' in t.type))
  check('payload: sUniqueID BHR-EV-<id>', t.type.sUniqueID === 'BHR-EV-' + ev.id)
  check('payload: client has only sPaperlessID', JSON.stringify(Object.keys(t.client)) === '["sPaperlessID"]' && t.client.sPaperlessID === 'ow2rm6a9yg')
  check('payload: one item "… · 30%", dPrice 600, dCount 1, bVAT0 false', t.items.length === 1 && t.items[0].sProductName === 'גיוס · משרה R45001 · מועמד C45001 · 30%' && t.items[0].dPrice === 600 && t.items[0].dCount === 1 && t.items[0].bVAT0 === false, JSON.stringify(t.items))
  check('payload: no position/candidate NAME, no remark, no date', !j.includes('סודי') && !('sRemark' in t.type) && !/"dt|Date/.test(j))
  console.log('   payload sent:', j)
  const m2 = mock({ '/api/invoices/create': { invoices: [{ sURL: 'https://x.s3.amazonaws.com/p.jpg', sInvoiceNumber: '99002' }] } })
  const p1 = await run(m2, { action: 'preview', event_id: d.events[0].id })
  const p3 = await run(m2, { action: 'preview', event_id: d.events[2].id })
  check('advance line "מקדמה"', p1.json.item_line === 'גיוס · משרה R45001 · מועמד C45001 · מקדמה', p1.json.item_line)
  check('70% line', p3.json.item_line === 'גיוס · משרה R45001 · מועמד C45001 · 70%', p3.json.item_line)
  check('preview: bIsPreview true + distinct sUniqueID, no claim, no write', m2.calls[0].body.type.bIsPreview === true && m2.calls[0].body.type.sUniqueID.endsWith('-PREVIEW') && (await getEvent(d.events[0].id)).paperless_issue_status === null)
  check('preview returns expected number + 18% VAT', p3.json.expected_number === '99002' && p3.json.vat_agorot === 25200 && p3.json.amount_agorot === 140000, JSON.stringify(p3.json))
  const again = await run(mock({ '/api/invoices/create': createOk(99003) }), { action: 'issue', event_id: ev.id })
  check('second click after success → rejected, no call', again.json.ok === false && again.json.code === 'has_invoice')
}

console.log('— D6 duplicates: two concurrent issues → exactly one reaches Paperless —')
{
  const d = await makeDeal()
  const m = mock({ '/api/invoices/create': async () => { await new Promise((r) => setTimeout(r, 500)); return createOk(99010) } })
  const [a, b] = await Promise.all([run(m, { action: 'issue', event_id: d.events[1].id }), run(m, { action: 'issue', event_id: d.events[1].id })])
  check('one succeeded, one rejected (busy)', [a, b].filter((x) => x.json.ok).length === 1 && [a, b].some((x) => x.json.code === 'busy'), JSON.stringify([a.json, b.json]))
  check('mock received exactly 1 create', creates(m).length === 1)
}

console.log('— D6/D7 unknown + reconcile —')
let unkId
{
  const d = await makeDeal(); const ev = d.events[1]; unkId = ev.id
  const r = await run(mock({ '/api/invoices/create': timeout }), { action: 'issue', event_id: ev.id })
  const row = await getEvent(ev.id)
  check('timeout → status unknown, no number written', r.json.code === 'unknown' && row.paperless_issue_status === 'unknown' && row.invoice_number === null, JSON.stringify(r.json))
  const m2 = mock({ '/api/invoices/create': createOk(1) })
  check('issue blocked while unknown — never auto-retried (0 calls)', (await run(m2, { action: 'issue', event_id: ev.id })).json.code === 'unknown' && m2.calls.length === 0)
  check('preview also blocked while unknown', (await run(m2, { action: 'preview', event_id: ev.id })).json.code === 'unknown' && m2.calls.length === 0)

  const docs0 = { documents: [{ sDocumentID: 'a', sDocNumber: '88001', sInvoiceType: 'InvoiceReceipt', iAmount100: 60000 }, { sDocumentID: 'b', sDocNumber: '88002', sInvoiceType: 'Bill', iAmount100: 12345 }] }
  const m3 = mock({ '/api/documents/search': docs0 })
  const s0 = await run(m3, { action: 'reconcile', event_id: ev.id })
  check('reconcile 0 matches + re-issue warning', s0.json.ok && s0.json.matches.length === 0 && s0.json.warning === 'ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת', JSON.stringify(s0.json))
  check('exactly ONE search, window today±1, this client', m3.calls.length === 1 && m3.calls[0].body.sClientID === 'ow2rm6a9yg' && m3.calls[0].body.dtStart.slice(0, 10) < todayJ && m3.calls[0].body.dtEnd.slice(0, 10) > todayJ, JSON.stringify(m3.calls[0]))
  const mf = await run(mock(), { action: 'reconcile', event_id: ev.id, resolution: 'failed' })
  check('mark failed', mf.json.ok && (await getEvent(ev.id)).paperless_issue_status === 'failed')
  const m4 = mock({ '/api/invoices/create': createOk(99020) })
  const r4 = await run(m4, { action: 'issue', event_id: ev.id })
  check('after failed → a new claim, issue works', r4.json.ok && creates(m4).length === 1 && (await getEvent(ev.id)).invoice_number === '99020', JSON.stringify(r4.json))
}
{
  const d = await makeDeal(); const ev = d.events[1]
  await run(mock({ '/api/invoices/create': timeout }), { action: 'issue', event_id: ev.id })
  const one = { documents: [
    { sDocumentID: 'D1', dt: todayJ + 'T00:00:00', sDocNumber: '88101', sInvoiceType: 'Bill', iAmount100: 60000, iVAT100: 10800, sURL: S3 },
    { sDocumentID: 'D0', sDocNumber: '88100', sInvoiceType: 'Bill', iAmount100: 99999, sURL: S3 }] }
  const m = mock({ '/api/documents/search': one })
  const s = await run(m, { action: 'reconcile', event_id: ev.id })
  check('reconcile 1 match listed (amount + Bill only)', s.json.ok && s.json.matches.length === 1 && s.json.matches[0].number === '88101', JSON.stringify(s.json))
  const mm = s.json.matches[0]
  const cf = await run(m, { action: 'reconcile', event_id: ev.id, resolution: 'confirm', number: mm.number, document_id: mm.document_id, amount_agorot: mm.amount_agorot, doc_date: mm.date, url: mm.url })
  const row = await getEvent(ev.id)
  check('confirm → issued, billed, number/date, PDF stored', cf.json.ok && row.paperless_issue_status === 'issued' && row.invoice_number === '88101' && row.status === 'billed' && row.invoice_date === todayJ && row.paperless_pdf_path === `${d.clientId}/88101.pdf`, JSON.stringify([cf.json, row.status, row.paperless_pdf_path]))
  check('confirm made NO extra Paperless call', m.calls.filter((c) => c.path.startsWith('/api')).length === 1)
  const d2 = await makeDeal(); const e2 = d2.events[1]
  await run(mock({ '/api/invoices/create': timeout }), { action: 'issue', event_id: e2.id })
  check('confirm with a wrong amount rejected', (await run(mock(), { action: 'reconcile', event_id: e2.id, resolution: 'confirm', number: '5', amount_agorot: 1 })).json.code === 'amount_mismatch')
  check('confirm with a number already used rejected', (await run(mock(), { action: 'reconcile', event_id: e2.id, resolution: 'confirm', number: '88101', amount_agorot: 60000 })).json.code === 'number_used')
  const two = { documents: [
    { sDocumentID: 'X1', dt: todayJ + 'T00:00:00', sDocNumber: '88201', sInvoiceType: 'Bill', iAmount100: 60000, sURL: S3 },
    { sDocumentID: 'X2', dt: todayJ + 'T00:00:00', sDocNumber: '88202', sInvoiceType: 'Bill', iAmount100: 60000, sURL: S3 }] }
  check('reconcile 2 matches listed (Oren picks)', (await run(mock({ '/api/documents/search': two }), { action: 'reconcile', event_id: e2.id })).json.matches.length === 2)
  check('reconcile refused on an event that is not unknown', (await run(mock(), { action: 'reconcile', event_id: unkId })).json.code === 'not_reconcilable')
}

console.log('— D8 errors: iCode 5 / 11 / other —')
{
  const cases = [[5, 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות', null], [11, 'שגיאת מספר הקצאה — יש לחדש את החיבור לחשבונית ישראל בפייפרלס', null], [7, 'שגיאה מפייפרלס (קוד 7): הלקוח לא יכול להיות שולח', 'הלקוח לא יכול להיות שולח']]
  for (const [code, msg, sm] of cases) {
    const d = await makeDeal(); const ev = d.events[1]
    const r = await run(mock({ '/api/invoices/create': () => { throw new PErr(code, 'g', 400, sm) } }), { action: 'issue', event_id: ev.id })
    const row = await getEvent(ev.id)
    check(`iCode ${code} → "${msg}"`, r.json.ok === false && r.json.error === msg && r.json.iCode === code, JSON.stringify(r.json))
    check('  nothing written to the row (no number/date, not billed), status failed → retry allowed', row.invoice_number === null && row.invoice_date === null && row.status !== 'billed' && row.paperless_issue_status === 'failed')
    check('  aParams never echoed', !JSON.stringify(r.json).includes('aParams'))
  }
  const d = await makeDeal()
  const r = await run(mock({ '/api/invoices/create': () => { throw new PErr(null, 'HTTP 502', 502) } }), { action: 'issue', event_id: d.events[1].id })
  check('HTTP 5xx without iCode → unknown (ambiguous)', r.json.code === 'unknown' && (await getEvent(d.events[1].id)).paperless_issue_status === 'unknown')
  const d2 = await makeDeal()
  const r2 = await run(mock({ '/api/invoices/create': { invoices: [{ sURL: S3 }] } }), { action: 'issue', event_id: d2.events[1].id })
  check('200 without a document number → unknown', r2.json.code === 'unknown' && (await getEvent(d2.events[1].id)).paperless_issue_status === 'unknown')
}

console.log('— D5 PDF fallback —')
{
  const d = await makeDeal(); const ev = d.events[1]
  const m = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: '99030' }] }, '/api/documents/search': () => { throw new PErr(5, 'x', 400) } })
  const r = await run(m, { action: 'issue', event_id: ev.id })
  const row = await getEvent(ev.id)
  check('number written even though the PDF could not be fetched (rate limit)', r.json.ok && row.invoice_number === '99030' && row.status === 'billed' && row.paperless_pdf_path === null && !!r.json.pdf_message, JSON.stringify(r.json))
  check('exactly one search attempted', m.calls.filter((c) => c.path === '/api/documents/search').length === 1)
  const m2 = mock({ '/api/documents/search': { documents: [{ sDocNumber: '99030', sInvoiceType: 'Bill', iAmount100: 60000, sURL: S3 }, { sDocNumber: '99030', sInvoiceType: 'InvoiceReceipt', sURL: S3 }] } })
  const f = await run(m2, { action: 'fetch_pdf', event_id: ev.id })
  check('fetch_pdf later stores the PDF', f.json.ok && (await getEvent(ev.id)).paperless_pdf_path === `${d.clientId}/99030.pdf`, JSON.stringify(f.json))
  const d2 = await makeDeal()
  const m3 = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: '99031' }] }, '/api/documents/search': { documents: [{ sDocNumber: '99031', sInvoiceType: 'Bill', sURL: S3 }] } })
  const r3 = await run(m3, { action: 'issue', event_id: d2.events[1].id })
  check('no URL in the create response → found by ONE documents.search', r3.json.ok && (await getEvent(d2.events[1].id)).paperless_pdf_path === `${d2.clientId}/99031.pdf` && m3.calls.filter((c) => c.path === '/api/documents/search').length === 1)
  const d3 = await makeDeal()
  const m4 = mock({ '/api/invoices/create': { invoices: [{ sInvoiceNumber: '99032', sURL: 'https://evil.example.com/x.pdf' }] }, '/api/documents/search': { documents: [] } })
  const r4 = await run(m4, { action: 'issue', event_id: d3.events[1].id })
  check('non-S3 URL is never downloaded', !m4.calls.some((c) => c.path === 'DOWNLOAD') && r4.json.ok)
}

console.log('— stale issuing —')
{
  const d = await makeDeal(); const ev = d.events[1]
  await svc.from('billing_events').update({ paperless_issue_status: 'issuing', paperless_issue_started_at: new Date(Date.now() - 10 * 60000).toISOString() }).eq('id', ev.id)
  check('stale issuing blocked for issue', (await run(mock({ '/api/invoices/create': createOk(1) }), { action: 'issue', event_id: ev.id })).json.code === 'stale_issuing')
  check('stale issuing is reconcilable', (await run(mock({ '/api/documents/search': { documents: [] } }), { action: 'reconcile', event_id: ev.id })).json.ok === true)
  await svc.from('billing_events').update({ paperless_issue_status: 'issuing', paperless_issue_started_at: new Date().toISOString() }).eq('id', ev.id)
  check('fresh issuing → "בתהליך"', (await run(mock(), { action: 'issue', event_id: ev.id })).json.code === 'issuing')
}

console.log('— D6 deal-save safety + guard triggers —')
{
  const d = await makeDeal(); const [e1, e2, e3] = d.events
  await run(mock({ '/api/invoices/create': createOk(99040) }), { action: 'issue', event_id: e1.id })
  await run(mock({ '/api/invoices/create': timeout }), { action: 'issue', event_id: e2.id })
  const snap = async () => (await svc.from('billing_events').select('*').eq('transaction_id', d.dealId).order('event_index')).data.map(({ updated_at, ...r }) => r)
  const before = await snap()
  const drafts = [
    { event_index: 1, amount: 1500, description: 'x', billing_date: '2026-12-01', status: 'pending', advance_applied: 1500, supplier_amount: 0 },
    { event_index: 2, amount: 900, description: 'x', billing_date: '2026-12-01', status: 'pending', advance_applied: 0, supplier_amount: 0 },
    { event_index: 3, amount: 2100, description: 'x', billing_date: '2026-12-01', status: 'pending', advance_applied: 0, supplier_amount: 0 },
  ]
  const { error } = await adm.client.rpc('save_transaction_with_events', { p_mode: 'update', p_id: d.dealId, p_payload: { salary: 30000, net_invoice_amount: 4500 }, p_events: drafts, p_flip_to_bill: true, p_work_end_date: '2026-12-02' })
  check('deal save through the REAL RPC succeeded', !error, error?.message)
  const after = await snap()
  const strip = ({ status, ...r }) => r
  const same = (i) => JSON.stringify(strip(before[i])) === JSON.stringify(strip(after[i]))
  check('issued event unchanged (every column incl. paperless_*)', same(0), JSON.stringify([before[0], after[0]]))
  check('unknown event unchanged (kept, same id/amount/paperless_*; only the standard pending→to_bill flip; not cancelled by work_end_date)', same(1) && ['pending', 'to_bill'].includes(after[1].status), JSON.stringify([before[1], after[1]]))
  check('control: the plain pending event WAS regenerated (the save did run)', Number(after[2].amount) === 2100, JSON.stringify(after[2]))

  const d2 = await makeDeal(); const [x1, x2] = d2.events
  await svc.from('billing_events').update({ billing_date: '2027-03-01' }).eq('transaction_id', d2.dealId)
  await run(mock({ '/api/invoices/create': timeout }), { action: 'issue', event_id: x2.id })
  const pr = await adm.client.rpc('set_placement_status', { p_transaction_id: d2.dealId, p_status: 'not_completed', p_date: '2026-12-02', p_dry_run: false })
  check('placement "לא הושלמה" keeps an unknown event (kept + warning)', !pr.error && (await getEvent(x2.id)).status !== 'cancelled' && JSON.stringify(pr.data).includes('issued_after_status_date'), JSON.stringify(pr.error ?? pr.data).slice(0, 300))
  check('  control: a plain future event WAS cancelled', (await getEvent(x1.id)).status === 'cancelled')

  const g1 = await adm.client.from('billing_events').update({ paperless_issue_status: 'failed' }).eq('id', e2.id).select('id')
  check('admin cannot write paperless_issue_status directly', !!g1.error, JSON.stringify(g1))
  const g2 = await adm.client.from('billing_events').delete().eq('id', e2.id).select('id')
  check('admin cannot delete an unknown event', !!g2.error && !!(await getEvent(e2.id)), JSON.stringify(g2.error))
  const g3 = await adm.client.from('billing_events').update({ amount: 1 }).eq('id', e2.id).select('id')
  check('amount of an unknown event cannot be changed', !!g3.error, JSON.stringify(g3))
  const g4 = await adm.client.rpc('bhr_claim_paperless_issue', { p_event_id: e2.id })
  check('claim on an unknown event raises', !!g4.error && String(g4.error.message).includes('paperless_claim_busy'), JSON.stringify(g4.error))
  const rec = await signIn('recruiter')
  check('recruiter cannot call the claim RPC', !!(await rec.client.rpc('bhr_claim_paperless_issue', { p_event_id: e2.id })).error)
  const adn = await signIn('administration')
  check('מנהלה cannot call the claim RPC', !!(await adn.client.rpc('bhr_claim_paperless_issue', { p_event_id: e2.id })).error)
  const e3n = (await snap())[2]
  const g7 = await adm.client.from('billing_events').update({ invoice_number: '55555' }).eq('id', e3n.id).select('id')
  const e3r = await getEvent(e3n.id)
  check('manual invoice-number entry still works; paperless columns untouched', !g7.error && e3r.invoice_number === '55555' && e3r.paperless_issue_status === null)
}

console.log('— payload unit test —')
for (const preview of [true, false]) {
  const p = buildBillPayload({ preview, eventId: 'abc', paperlessClientId: 'xyz', itemLine: 'line', amountAgorot: 123456 })
  check(`buildBillPayload(preview=${preview}): notify flags are 1/1`, p.type.iNotifyClientByEmail === 1 && p.type.iNotifyClientBySMS === 1)
  check('  dPrice 1234.56, bVAT0 false, no remark', p.items[0].dPrice === 1234.56 && p.items[0].bVAT0 === false && !('sRemark' in p.type))
}
console.log(fails === 0 ? '\nHARNESS: ALL PASS' : `\nHARNESS: ${fails} FAIL`)
process.exit(fails ? 1 : 0)
