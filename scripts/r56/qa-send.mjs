// Repair 56 QA — the receipt e-mail (send-billing-email kind 'receipt'): REAL handler + REAL database + MOCK Microsoft.
// Also: the 60-day upsell rule over invoice + receipt (the SAME emailLog.ts query the dialog runs), and one rendered body per
// line variant. NO real e-mail is sent; the mock exists only in this test wiring.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import { svc, makeInvoicedDeal, getEvent, state, URL_, TAG } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
const F = (fn, f) => `${root}/supabase/functions/${fn}/${f}`
writeFileSync(`${tmp}/r56-send-entry.ts`, [
  `export { handle as sendHandle } from '${F('send-billing-email', 'handler.ts')}'`,
  `export { encryptText } from '${F('send-billing-email', 'lib/tokenCrypto.ts')}'`,
  `export * from '${F('send-billing-email', 'lib/receiptEmail.ts')}'`,
  `export { defaultUpsell } from '${F('send-billing-email', 'lib/billingEmail.ts')}'`,
  `export { fetchLastUpsell, fetchLastReceiptSend } from '${root}/src/lib/emailLog.ts'`,
].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r56-send-entry.ts" --format esm --platform node -o "${tmp}/r56-send.bundle.mjs"`, { stdio: 'pipe' })
const M = await import(pathToFileURL(`${tmp}/r56-send.bundle.mjs`).href + '?t=' + Date.now())

let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const s = state()
const adminId = s.users.admin.id
const ENC = randomBytes(32).toString('base64')
const CFG = { tenant: 't', clientId: 'c', clientSecret: 'x', redirectUri: `${URL_}/functions/v1/ms-oauth-callback` }
const PDF = (len) => { const b = new Uint8Array(len); b.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10]); return b }

function mockMs() {
  const calls = []
  const f = async (url, init = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? String(init.body) : '' })
    if (u.includes('/oauth2/v2.0/token')) return new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT2' }), { status: 200 })
    if (u.endsWith('/me/sendMail')) return new Response(null, { status: 202 })
    return new Response('{}', { status: 500 })
  }
  return { f, calls, sends: () => calls.filter((c) => c.url.endsWith('/me/sendMail')) }
}
await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: 'oren@banani-hr.com', refresh_token_enc: await M.encryptText(ENC, 'RT'), last_error: null })
const dep = (m, off = 0) => ({ admin: svc, f: m.f, cfg: CFG, encKey: ENC, now: () => new Date(Date.now() + off), userId: adminId })

/** An event with an ISSUED receipt + its stored PDF (set by the service role, as the edge function would). */
async function receiptEvent(o = {}) {
  const d = await makeInvoicedDeal({ fake: true, ...o })
  const num = String(40000 + Math.floor(Math.random() * 9000))
  const path = `receipts/${d.clientId}/${num}.pdf`
  if (!o.noPdf) await svc.storage.from('paperless-invoices').upload(path, PDF(2500), { contentType: 'application/pdf', upsert: true })
  await svc.from('billing_events').update({ receipt_number: num, status: 'paid', paperless_receipt_status: 'issued', paperless_receipt_pdf_path: o.noPdf ? null : path, invoice_sent: true, invoice_send_date: '2026-12-02', invoice_send_date_is_manual: true }).eq('id', d.ev.id)
  return { ...d, num, id: d.ev.id }
}
const body = (e, o = {}) => ({ kind: 'receipt', event_id: e.id, to: ['test-r56-client@example.com'], body: `שלום ${TAG}\n\nתודה, התשלום התקבל.`, upsell_key: null, ...o })

console.log('— receipt send (mock Graph, real DB) —')
{
  const e = await receiptEvent()
  const before = await getEvent(e.id)
  const m = mockMs()
  const r = await M.sendHandle(body(e, { upsell_key: 'jobs', subject: 'EVIL', report_pdf_b64: Buffer.from(PDF(4000)).toString('base64') }), dep(m))
  check('ok sent, not "marked"', r.json.ok === true && r.json.sent === true && r.json.marked === false, JSON.stringify(r.json))
  const msg = JSON.parse(m.sends()[0].body)
  check(`subject = "BANANI HR | חשבונית מס/קבלה ${e.num}" (client subject ignored)`, msg.message.subject === `BANANI HR | חשבונית מס/קבלה ${e.num}`, msg.message.subject)
  const att = msg.message.attachments
  check(`ONE attachment "חשבונית מס-קבלה ${e.num} - BANANI HR.pdf" = the stored receipt (report ignored)`, att.length === 1 && att[0].name === `חשבונית מס-קבלה ${e.num} - BANANI HR.pdf` && Buffer.from(att[0].contentBytes, 'base64').length === 2500, JSON.stringify(att.map((a) => a.name)))
  const after = await getEvent(e.id)
  check('invoice_sent / invoice_send_date / manual flag untouched', after.invoice_sent === before.invoice_sent && after.invoice_send_date === before.invoice_send_date && after.invoice_send_date_is_manual === before.invoice_send_date_is_manual && after.updated_at === before.updated_at)
  const { data: logs } = await svc.from('billing_event_emails').select('*').eq('billing_event_id', e.id)
  check("log row kind='receipt', sent, upsell jobs, no reminder level", logs.length === 1 && logs[0].kind === 'receipt' && logs[0].graph_status === 'sent' && logs[0].upsell_key === 'jobs' && logs[0].reminder_level === null, JSON.stringify(logs))
  const m2 = mockMs()
  check('double click within 30 s → too_soon', (await M.sendHandle(body(e), dep(m2))).json.code === 'too_soon' && m2.sends().length === 0)
  const sentAt = await M.fetchLastReceiptSend(svc, e.id)
  check('fetchLastReceiptSend returns the send ("נשלח ללקוח ב-…")', !!sentAt)
  // an invoice e-mail on the same event is NOT blocked by the receipt guard (separate kind)
}
{
  const cases = [
    ['no receipt PDF stored', { noPdf: true }, {}, 'no_pdf'],
    ['no recipients', {}, { to: [] }, 'bad_recipients'],
    ['bad address', {}, { to: ['nope'] }, 'bad_recipients'],
    ['empty body', {}, { body: ' ' }, 'bad_body'],
  ]
  for (const [name, eo, bo, code] of cases) {
    const e = await receiptEvent(eo)
    const m = mockMs()
    const r = await M.sendHandle(body(e, bo), dep(m))
    check(`${name} → ${code}, nothing sent`, r.json.code === code && m.sends().length === 0, JSON.stringify(r.json))
  }
  const d = await makeInvoicedDeal({ fake: true })
  const m = mockMs()
  check('event without a receipt → no_pdf', (await M.sendHandle(body({ id: d.ev.id }), dep(m))).json.code === 'no_pdf' && m.calls.length === 0)
}

console.log('— 60-day upsell rule over invoice + receipt (reminders excluded) —')
{
  const e = await receiptEvent()
  const cid = e.clientId
  await svc.from('billing_event_emails').delete().eq('client_id', cid)
  const ins = (kind, upsell, daysAgo, extra = {}) => svc.from('billing_event_emails').insert({ billing_event_id: e.id, client_id: cid, to_emails: ['a@example.com'], subject: TAG, body: TAG, upsell_key: upsell, graph_status: 'sent', sent_at: new Date(Date.now() - daysAgo * 86400000).toISOString(), sent_by: adminId, kind, ...extra })
  const now = Date.now()
  check('no e-mails → checked, jobs', JSON.stringify(M.defaultUpsell(await M.fetchLastUpsell(svc, cid), now)) === JSON.stringify({ checked: true, key: 'jobs' }))
  await ins('receipt', 'jobs', 10)
  const a = M.defaultUpsell(await M.fetchLastUpsell(svc, cid), now)
  check('a RECEIPT e-mail with an upsell 10 days ago counts → unchecked, other option', a.checked === false && a.key === 'training', JSON.stringify(a))
  await svc.from('billing_event_emails').delete().eq('client_id', cid)
  await ins('invoice', 'training', 70)
  await ins('reminder', null, 1, { reminder_level: 1 })
  const b = M.defaultUpsell(await M.fetchLastUpsell(svc, cid), now)
  check('invoice upsell 70 days ago + a fresh reminder → checked (reminders never count)', b.checked === true && b.key === 'jobs', JSON.stringify(b))
  await ins('invoice', 'jobs', 59)
  check('invoice upsell 59 days ago → unchecked', M.defaultUpsell(await M.fetchLastUpsell(svc, cid), now).checked === false)
  const bad = await svc.from('billing_event_emails').insert({ billing_event_id: e.id, client_id: cid, to_emails: ['a@example.com'], subject: TAG, body: TAG, upsell_key: 'jobs', graph_status: 'sent', sent_at: new Date().toISOString(), sent_by: adminId, kind: 'reminder', reminder_level: 1 })
  check('DB CHECK: a reminder can never carry an upsell', !!bad.error)
  const bad2 = await svc.from('billing_event_emails').insert({ billing_event_id: e.id, client_id: cid, to_emails: ['a@example.com'], subject: TAG, body: TAG, graph_status: 'sent', sent_at: new Date().toISOString(), sent_by: adminId, kind: 'receipt', reminder_level: 2 })
  check('DB CHECK: a receipt row cannot carry a reminder level', !!bad2.error)
}

console.log('— texts: one body per line variant —')
{
  const sib = [{ event_index: 1, advance_applied: 1000, status: 'billed' }, { event_index: 2, advance_applied: 0, status: 'billed' }, { event_index: 3, advance_applied: 0, status: 'billed' }]
  check('גיוס advance → first', M.receiptLineKind('גיוס', sib[0], sib) === 'giyus_first')
  check('גיוס first split → first', M.receiptLineKind('גיוס', sib[1], sib) === 'giyus_first')
  check('גיוס last split → last', M.receiptLineKind('גיוס', sib[2], sib) === 'giyus_last')
  check('גיוס single 100% → first (literal B/C rule)', M.receiptLineKind('גיוס', { event_index: 1, advance_applied: 0 }, [{ event_index: 1, advance_applied: 0 }]) === 'giyus_first')
  check('שירות משאבי אנוש → hours', M.receiptLineKind('שירות משאבי אנוש', sib[0], sib) === 'hours')
  check('הדרכה → training', M.receiptLineKind('הדרכה', sib[0], sib) === 'training')
  check('other → none', M.receiptLineKind('ייעוץ', sib[0], sib) === 'none')
  const variants = [
    ['גיוס ראשון', { kind: 'giyus_first', positionName: 'מנהלת כספים' }],
    ['גיוס ראשון — ללא שם משרה', { kind: 'giyus_first' }],
    ['גיוס אחרון', { kind: 'giyus_last', positionName: 'מנהלת כספים', candidateName: 'דנה לוי' }],
    ['גיוס אחרון — ללא שמות', { kind: 'giyus_last' }],
    ['שעות', { kind: 'hours', monthIso: '2026-11-30' }],
    ['שעות — ללא חודש', { kind: 'hours' }],
    ['הדרכה', { kind: 'training', trainingName: 'סדנת ראיונות' }],
    ['הדרכה — ללא שם', { kind: 'training' }],
    ['אחר (ללא שורה)', { kind: 'none' }],
  ]
  for (const [label, v] of variants) {
    const text = M.buildReceiptBody({ receiptNumber: '30125', line: M.receiptLine(v), upsell: label.startsWith('גיוס ראשון') && !label.includes('ללא') ? 'jobs' : null })
    console.log(`\n===== ${label} =====\n${text}\n`)
    check(`${label}: no "מקדמה", no emoji, no "אחריות", no "—" placeholder, starts "שלום,"`, !/מקדמה|אחריות/.test(text) && !/\p{Extended_Pictographic}/u.test(text) && !/ — \n|undefined|null/.test(text) && text.startsWith('שלום,'), text)
    check(`${label}: contains "מצורפת חשבונית מס/קבלה 30125"`, text.includes('תודה, התשלום התקבל. מצורפת חשבונית מס/קבלה 30125.'))
  }
}

await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
console.log(`\n${n - fails}/${n} passed${fails ? ` — ${fails} FAILED` : ''}`)
process.exit(fails ? 1 : 0)
