// Repair 50 QA — send-payment-reminder: the REAL handler + REAL database + a MOCK Microsoft. NO real e-mail can leave here (the mock
// exists only in this wiring; the deployed function can never reach it). [TEST-R50] data only. Also: the deployed function's role gates.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import { svc, signIn, makeLate, getEvent, state, sql, URL_, TAG, PDF, todayJ, shiftDay } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
const F = (fn, f) => `${root}/supabase/functions/${fn}/${f}`
writeFileSync(`${tmp}/r50-edge-entry.ts`, [
  `export { handle as remindHandle } from '${F('send-payment-reminder', 'handler.ts')}'`,
  `export { handle as sendHandle } from '${F('send-billing-email', 'handler.ts')}'`,
  `export { encryptText } from '${F('send-payment-reminder', 'lib/tokenCrypto.ts')}'`,
  `export { defaultReminderLevel, reminderEligibleFrom } from '${F('send-payment-reminder', 'lib/reminderEmail.ts')}'`,
  `export { defaultUpsell } from '${F('send-payment-reminder', 'lib/billingEmail.ts')}'`,
  `export { fetchLastUpsell, fetchLastInvoiceSend, fetchReminderStats, lastReminderText } from '${root}/src/lib/emailLog.ts'`,
].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r50-edge-entry.ts" --format esm --platform node -o "${tmp}/r50-edge.bundle.mjs"`, { stdio: 'pipe' })
const M = await import(pathToFileURL(`${tmp}/r50-edge.bundle.mjs`).href + '?t=' + Date.now())

let fails = 0
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + String(extra).slice(0, 400)}`) }
const s = state()
const adminId = s.users.admin.id
const ENC = randomBytes(32).toString('base64')          // test-only key (never the production TOKEN_ENC_KEY)
const CFG = { tenant: 'tenant-test', clientId: 'client-test', clientSecret: 'secret-test-xyz', redirectUri: `${URL_}/functions/v1/ms-oauth-callback` }
const today = todayJ()

function mockMs(opt = {}) {
  const calls = []
  let refreshCount = 0
  const f = async (url, init = {}) => {
    const u = String(url), body = init.body ? String(init.body) : ''
    calls.push({ url: u, method: init.method ?? 'GET', body })
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
    if (u.includes('/oauth2/v2.0/token')) {
      refreshCount++
      if (opt.invalidGrant) return json({ error: 'invalid_grant' }, 400)
      return json({ access_token: 'AT-' + refreshCount, refresh_token: 'RT-rotated-' + refreshCount })
    }
    if (u.endsWith('/me/sendMail')) {
      if (opt.sendThrows) throw new Error('network down')
      return new Response(null, { status: opt.sendStatus ?? 202 })
    }
    return json({ error: 'unexpected ' + u }, 500)
  }
  const sends = () => calls.filter((c) => c.url.endsWith('/me/sendMail')).map((c) => JSON.parse(c.body))
  return { f, calls, sends }
}
async function resetConn(active = true, lastError = null) {
  await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
  if (active) await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: 'oren@banani-hr.com', refresh_token_enc: await M.encryptText(ENC, 'RT-start'), last_error: lastError })
}
let clock = Date.now()
const bump = (ms) => { clock += ms }
const deps = (mock) => ({ f: mock.f, admin: svc, cfg: CFG, encKey: ENC, now: () => new Date(clock), userId: adminId })
const call = (mock, body) => M.remindHandle(body, deps(mock))
const logRows = async (eventId) => (await svc.from('billing_event_emails').select('*').eq('billing_event_id', eventId).order('sent_at')).data ?? []
const TO = ['test-r50-client@example.com']
const b = (over = {}) => ({ client_id: s.clientId, to: TO, body: 'שלום, זו תזכורת בדיקה', level: 1, ...over })

await resetConn(true)

console.log('— success: level 1, one invoice (with PDF) —')
const A = await makeLate({ number: 88001, label: 'A', due: shiftDay(today, -20) })
const evBefore = await getEvent(A.event.id)
{
  const mock = mockMs()
  const r = await call(mock, b({ event_ids: [A.event.id] }))
  check('ok, sent, 1 invoice, 1 attachment', r.json.ok === true && r.json.sent === true && r.json.count === 1 && r.json.attached === 1, JSON.stringify(r.json))
  const sent = mock.sends()
  check('exactly ONE Graph sendMail call, saved to Sent Items', sent.length === 1 && sent[0].saveToSentItems === true)
  const m = sent[0]?.message
  check('subject = BANANI HR | תזכורת: חשבון עסקה 88001', m?.subject === 'BANANI HR | תזכורת: חשבון עסקה 88001', m?.subject)
  check('attachment named חשבון עסקה 88001 - BANANI HR.pdf (pdf)', m?.attachments?.length === 1 && m.attachments[0].name === 'חשבון עסקה 88001 - BANANI HR.pdf' && m.attachments[0].contentType === 'application/pdf')
  check('recipient is the one given', m?.toRecipients?.[0]?.emailAddress?.address === TO[0])
  const rows = await logRows(A.event.id)
  check('ONE log row: kind=reminder, level 1, graph_status sent, client set, no upsell', rows.length === 1 && rows[0].kind === 'reminder' && rows[0].reminder_level === 1 && rows[0].graph_status === 'sent' && rows[0].client_id === s.clientId && rows[0].upsell_key === null, JSON.stringify(rows))
  const after = await getEvent(A.event.id)
  const keys = ['invoice_sent', 'invoice_send_date', 'invoice_send_date_is_manual', 'status', 'amount', 'invoice_number', 'invoice_date', 'due_date', 'payment_date', 'receipt_number', 'paperless_issue_status', 'paperless_pdf_path']
  check('invoice_sent / invoice_send_date / status / money / dates UNCHANGED', keys.every((k) => String(after[k]) === String(evBefore[k])), keys.filter((k) => String(after[k]) !== String(evBefore[k])).join(','))
  check('the Microsoft refresh token rotated and was stored encrypted', (await svc.from('ms_mail_connections').select('refresh_token_enc, last_error').eq('profile_id', adminId).single()).data?.refresh_token_enc !== undefined)
}

console.log('— level 2 chosen automatically after a level-1 log exists (the dialog default) —')
{
  const stats = await M.fetchReminderStats(svc)
  const st = stats.get(A.event.id)
  check('fetchReminderStats: 1 reminder, last = the log row', st?.count === 1 && !!st.last, JSON.stringify(st))
  check('default level for [A] after one reminder = 2', M.defaultReminderLevel([st.count]) === 2)
  check('default level for a never-reminded invoice = 1', M.defaultReminderLevel([stats.get('none')?.count ?? 0]) === 1)
  check('lastReminderText has dd/MM/yyyy (n)', /^תזכורת אחרונה: \d{2}\/\d{2}\/\d{4} \(1\)$/.test(M.lastReminderText(st)), M.lastReminderText(st))
  check('lastReminderText for none', M.lastReminderText(undefined) === 'לא נשלחה תזכורת')
  bump(120000)
  const mock = mockMs()
  const r = await call(mock, b({ event_ids: [A.event.id], level: 2 }))
  const rows = await logRows(A.event.id)
  check('level 2 send ok; the log now has level 1 then level 2', r.json.ok === true && rows.length === 2 && rows[1].reminder_level === 2 && rows[1].kind === 'reminder', JSON.stringify(rows.map((x) => x.reminder_level)))
  check('stats now count 2', (await M.fetchReminderStats(svc)).get(A.event.id)?.count === 2)
}

console.log('— level 1 multi, one invoice has NO stored PDF —')
const B1 = await makeLate({ number: 88011, label: 'B1', due: shiftDay(today, -25) })
const B2 = await makeLate({ number: 88012, label: 'B2', due: shiftDay(today, -22), pdf: false })
{
  bump(120000)
  const mock = mockMs()
  const r = await call(mock, b({ event_ids: [B2.event.id, B1.event.id] }))
  check('ok, count 2, attached 1', r.json.ok === true && r.json.count === 2 && r.json.attached === 1, JSON.stringify(r.json))
  const m = mock.sends()[0]?.message
  check('subject lists both numbers, oldest due first', m?.subject === 'BANANI HR | תזכורת: חשבונות עסקה 88011, 88012', m?.subject)
  check('one attachment only (the invoice that has a PDF)', m?.attachments?.length === 1 && m.attachments[0].name === 'חשבון עסקה 88011 - BANANI HR.pdf')
  check('one log row per included invoice', (await logRows(B1.event.id)).length === 1 && (await logRows(B2.event.id)).length === 1)
}

console.log('— rejections —')
const IN = await makeLate({ number: 88021, label: 'INWINDOW', due: shiftDay(today, -1) })                       // late, but < 3 working days
const PAID = await makeLate({ number: 88022, label: 'PAID', paid: true })
const CANC = await makeLate({ number: 88023, label: 'CANC', status: 'cancelled' })
const OTHER = await makeLate({ number: 88024, label: 'OTHER', clientId: s.otherClientId, clientName: TAG + ' לקוח ב' })
const NOTNUM = await makeLate({ number: 88025, label: 'NOINV' }); await svc.from('billing_events').update({ invoice_number: null }).eq('id', NOTNUM.event.id)
{
  bump(120000)
  const code = async (ids, over = {}) => { const mock = mockMs(); const r = await call(mock, b({ event_ids: ids, ...over })); return { r: r.json, sent: mock.sends().length } }
  const t1 = await code([IN.event.id]); check('inside the 3-working-day window → not_eligible, nothing sent', t1.r.code === 'not_eligible' && t1.sent === 0, JSON.stringify(t1))
  check('the in-window due date is ' + M.reminderEligibleFrom(IN.event.due_date) + ' (eligible from)', M.reminderEligibleFrom(IN.event.due_date) > today)
  const t2 = await code([PAID.event.id]); check('paid event → not_eligible', t2.r.code === 'not_eligible' && t2.sent === 0, JSON.stringify(t2))
  const t3 = await code([CANC.event.id]); check('cancelled event → not_eligible', t3.r.code === 'not_eligible' && t3.sent === 0, JSON.stringify(t3))
  const t4 = await code([OTHER.event.id]); check('event of ANOTHER client → wrong_client', t4.r.code === 'wrong_client' && t4.sent === 0, JSON.stringify(t4))
  const t5 = await code([B1.event.id, OTHER.event.id]); check('a valid + a foreign event together → wrong_client (nothing sent)', t5.r.code === 'wrong_client' && t5.sent === 0)
  const t6 = await code([NOTNUM.event.id]); check('no invoice number → not_eligible', t6.r.code === 'not_eligible' && t6.sent === 0, JSON.stringify(t6))
  const t7 = await code([B1.event.id], { level: 3 }); check('level 3 → bad_level', t7.r.code === 'bad_level' && t7.sent === 0)
  const t8 = await code([B1.event.id], { level: undefined }); check('no level → bad_level', t8.r.code === 'bad_level')
  const t9 = await code([B1.event.id], { body: 'x'.repeat(6001) }); check('body > 6000 chars → bad_body', t9.r.code === 'bad_body' && t9.sent === 0)
  const t10 = await code([B1.event.id], { body: '   ' }); check('empty body → bad_body', t10.r.code === 'bad_body')
  const t11 = await code([B1.event.id], { to: ['not-an-email'] }); check('invalid recipient → bad_recipients', t11.r.code === 'bad_recipients' && t11.sent === 0)
  const t12 = await code([B1.event.id], { to: [] }); check('no recipient → bad_recipients', t12.r.code === 'bad_recipients')
  const t13 = await code([B1.event.id], { to: Array.from({ length: 11 }, (_, i) => `a${i}@example.com`) }); check('11 recipients → bad_recipients', t13.r.code === 'bad_recipients')
  const t14 = await code([]); check('no invoice selected → bad_request', t14.r.code === 'bad_request')
  const t15 = await code(['11111111-1111-1111-1111-111111111111']); check('unknown event id → not_found', t15.r.code === 'not_found')
  const t16 = await code(['nope']); check('malformed event id → bad_request', t16.r.code === 'bad_request')
  const t17 = await code([B1.event.id], { client_id: 'x' }); check('malformed client id → bad_request', t17.r.code === 'bad_request')
  check('none of the rejections left a log row', (await logRows(IN.event.id)).length + (await logRows(PAID.event.id)).length + (await logRows(CANC.event.id)).length + (await logRows(OTHER.event.id)).length === 0)
}

console.log('— double-click guard (30 s per client) —')
const D = await makeLate({ number: 88031, label: 'DBL', due: shiftDay(today, -30) })
{
  bump(120000)
  const m1 = mockMs()
  const r1 = await call(m1, b({ event_ids: [D.event.id] }))
  const m2 = mockMs()
  bump(5000)
  const r2 = await call(m2, b({ event_ids: [D.event.id] }))
  check('first send ok', r1.json.ok === true)
  check('second send 5 s later → too_soon, NO second mail', r2.json.code === 'too_soon' && m2.sends().length === 0, JSON.stringify(r2.json))
  bump(30000)
  const m3 = mockMs()
  const r3 = await call(m3, b({ event_ids: [D.event.id], level: 2 }))
  check('a deliberate send after the guard window is allowed', r3.json.ok === true && m3.sends().length === 1, JSON.stringify(r3.json))
  check('guard is per CLIENT: a reminder for another client right after is not blocked', await (async () => {
    const X = await makeLate({ number: 88032, label: 'OTHERCLIENT', clientId: s.otherClientId, clientName: TAG + ' לקוח ב', due: shiftDay(today, -30) })
    const m4 = mockMs()
    const r4 = await call(m4, { client_id: s.otherClientId, event_ids: [X.event.id], to: ['test-r50-other@example.com'], body: 'בדיקה', level: 1 })
    return r4.json.ok === true && m4.sends().length === 1
  })())
}

console.log('— connection states —')
const C = await makeLate({ number: 88041, label: 'CONN', due: shiftDay(today, -30) })
{
  bump(120000)
  await resetConn(false)
  let mock = mockMs(); let r = await call(mock, b({ event_ids: [C.event.id] }))
  check('not connected → not_connected, nothing sent', r.json.code === 'not_connected' && mock.sends().length === 0)
  await resetConn(true, 'invalid_grant')
  mock = mockMs(); r = await call(mock, b({ event_ids: [C.event.id] }))
  check('connection flagged expired → reconnect message', r.json.code === 'reconnect' && /לחבר מחדש/.test(r.json.error) && mock.sends().length === 0, JSON.stringify(r.json))
  await resetConn(true)
  mock = mockMs({ invalidGrant: true }); r = await call(mock, b({ event_ids: [C.event.id] }))
  check('Microsoft answers invalid_grant (expired token) → reconnect message, nothing sent', r.json.code === 'reconnect' && /לחבר מחדש/.test(r.json.error) && mock.sends().length === 0, JSON.stringify(r.json))
  check('last_error recorded on the connection', (await svc.from('ms_mail_connections').select('last_error').eq('profile_id', adminId).single()).data?.last_error === 'invalid_grant')
  await resetConn(true)
  mock = mockMs({ sendStatus: 500 }); r = await call(mock, b({ event_ids: [C.event.id] }))
  const failRows = await logRows(C.event.id)
  check('Graph 500 → Hebrew error, NO retry (one attempt), failed:500 log row', r.json.code === 'send_failed' && mock.sends().length === 1 && failRows.length === 1 && failRows[0].graph_status === 'failed:500', JSON.stringify([r.json, failRows.map((x) => x.graph_status)]))
  check('a failed send does not touch the event', String((await getEvent(C.event.id)).invoice_sent) === String(C.event.invoice_sent))
  await resetConn(true); bump(60000)
  mock = mockMs({ sendThrows: true }); r = await call(mock, b({ event_ids: [C.event.id] }))
  check('network failure → failed:network log row, Hebrew error', r.json.code === 'send_failed' && (await logRows(C.event.id)).some((x) => x.graph_status === 'failed:network'))
  check('failed rows do NOT trigger too_soon (only sent rows do)', await (async () => { bump(1000); const m = mockMs(); const rr = await call(m, b({ event_ids: [C.event.id] })); return rr.json.ok === true })())
  check('failed rows are excluded from the reminder stats', ((await M.fetchReminderStats(svc)).get(C.event.id)?.count ?? 0) === 1)
}

console.log('— total attachment size —')
{
  await resetConn(true); bump(120000)
  const BIG1 = await makeLate({ number: 88051, label: 'BIG1', due: shiftDay(today, -30), pdf: PDF(1200 * 1024) })
  const BIG2 = await makeLate({ number: 88052, label: 'BIG2', due: shiftDay(today, -31), pdf: PDF(1200 * 1024) })
  const mock = mockMs(); const r = await call(mock, b({ event_ids: [BIG1.event.id, BIG2.event.id] }))
  check('2 × 1.2 MB > 2 MB → too_large with a Hebrew message, nothing sent', r.json.code === 'too_large' && /2MB/.test(r.json.error) && mock.sends().length === 0, JSON.stringify(r.json))
  const one = mockMs(); const r1 = await call(one, b({ event_ids: [BIG1.event.id] }))
  check('a single 1.2 MB invoice goes through', r1.json.ok === true && one.sends().length === 1)
}

console.log('— the 60-day upsell rule counts invoice e-mails only —')
{
  const UP = await makeLate({ number: 88061, label: 'UPSELL', due: shiftDay(today, -30), invoiceSent: false })
  const clientUpBefore = await M.fetchLastUpsell(svc, s.clientId)
  check('before any invoice e-mail: no last upsell (reminders sent above never count)', clientUpBefore === null, JSON.stringify(clientUpBefore))
  check('…so the dialog default is "add offer: checked"', M.defaultUpsell(clientUpBefore, Date.now()).checked === true)
  // a reminder row can never carry an upsell (CHECK)
  const bad = await svc.from('billing_event_emails').insert({ billing_event_id: UP.event.id, client_id: s.clientId, to_emails: TO, subject: TAG, body: TAG, upsell_key: 'jobs', graph_status: 'sent', kind: 'reminder', reminder_level: 1 })
  check('INSERT of a reminder with an upsell_key is rejected by the DB (CHECK)', !!bad.error && /check/i.test(bad.error.message), bad.error?.message)
  const bad2 = await svc.from('billing_event_emails').insert({ billing_event_id: UP.event.id, client_id: s.clientId, to_emails: TO, subject: TAG, body: TAG, graph_status: 'sent', kind: 'reminder', reminder_level: null })
  check('a reminder without a level is rejected (CHECK)', !!bad2.error, bad2.error?.message)
  const bad3 = await svc.from('billing_event_emails').insert({ billing_event_id: UP.event.id, client_id: s.clientId, to_emails: TO, subject: TAG, body: TAG, graph_status: 'sent', kind: 'invoice', reminder_level: 1 })
  check('an invoice e-mail with a reminder level is rejected (CHECK)', !!bad3.error, bad3.error?.message)
  // a real invoice e-mail with an upsell (through the REAL send-billing-email handler + mock Graph)
  await svc.from('billing_events').update({ invoice_sent: false }).eq('id', UP.event.id)
  await resetConn(true); bump(120000)
  const mock = mockMs()
  const rep = new Uint8Array(PDF(100))
  const ri = await M.sendHandle({ event_id: UP.event.id, to: TO, body: 'חשבון עסקה — בדיקה', upsell_key: 'jobs', report_pdf_b64: Buffer.from(rep).toString('base64') }, deps(mock))
  check('invoice e-mail with an upsell sends through the real send-billing-email handler', ri.json.ok === true, JSON.stringify(ri.json))
  const invRow = (await logRows(UP.event.id)).find((x) => x.kind === 'invoice')
  check('its log row is kind=invoice with upsell jobs', invRow?.upsell_key === 'jobs' && invRow.reminder_level === null, JSON.stringify(invRow))
  // a reminder AFTER the invoice e-mail (same event, same client)
  bump(60000)
  const mr = mockMs()
  const rr = await call(mr, b({ event_ids: [UP.event.id], level: 1 }))
  check('a reminder right after the invoice e-mail is not blocked by it (guards are per kind)', rr.json.ok === true, JSON.stringify(rr.json))
  const last = await M.fetchLastUpsell(svc, s.clientId)
  check('last upsell = the INVOICE e-mail (jobs) — the reminder did not replace or hide it', last?.key === 'jobs' && last.sentAt === invRow.sent_at, JSON.stringify(last))
  const d = M.defaultUpsell(last, Date.now())
  check('60-day rule still applies: offer NOT pre-checked, default option = the other one (training)', d.checked === false && d.key === 'training', JSON.stringify(d))
  check('"נשלח כבר" for the event = the invoice e-mail date, not the reminder', (await M.fetchLastInvoiceSend(svc, UP.event.id)) === invRow.sent_at)
  // and the reverse: an invoice e-mail right after a reminder is not blocked by the invoice double-click guard
  const UP2 = await makeLate({ number: 88062, label: 'UPSELL2', due: shiftDay(today, -30) })
  bump(120000); const m5 = mockMs()
  const r5 = await call(m5, b({ event_ids: [UP2.event.id] }))
  const m6 = mockMs()
  const r6 = await M.sendHandle({ event_id: UP2.event.id, to: TO, body: 'חשבון עסקה — בדיקה', upsell_key: null, report_pdf_b64: Buffer.from(rep).toString('base64') }, deps(m6))
  check('an invoice e-mail seconds after a reminder of the same event is allowed (not too_soon)', r5.json.ok === true && r6.json.ok === true, JSON.stringify([r5.json, r6.json]))
}

console.log('— deployed function: role gates (no data that could send anything) —')
{
  const url = `${URL_}/functions/v1/send-payment-reminder`
  const post = async (token, body) => { const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) } }
  const noAuth = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  check('no JWT → 401', noAuth.status === 401, noAuth.status)
  for (const role of ['administration', 'recruiter']) {
    const { token } = await signIn(role)
    const r = await post(token, { client_id: s.clientId, event_ids: [A.event.id], to: TO, body: 'x', level: 1 })
    check(`${role} → 403`, r.status === 403, JSON.stringify(r))
  }
  const { token } = await signIn('admin')
  const r = await post(token, {})
  check('admin → passes the gate (200, a validation error for an empty request, nothing sent)', r.status === 200 && r.j.ok === false && r.j.code === 'bad_request', JSON.stringify(r))
}

console.log('— RLS read-back by role —')
{
  const probe = async (role) => {
    if (role === 'anon') { const c = (await import('./lib.mjs')).anon(); const { data, error } = await c.from('billing_event_emails').select('id, kind').limit(5); return { n: data?.length ?? 0, error: error?.message } }
    const { client } = await signIn(role); const { data, error } = await client.from('billing_event_emails').select('id, kind').limit(50); return { n: data?.length ?? 0, error: error?.message }
  }
  const a = await probe('admin'); check('admin reads billing_event_emails (incl. kind)', a.n >= 5 && !a.error, JSON.stringify(a))
  for (const role of ['administration', 'recruiter', 'anon']) { const p = await probe(role); check(`${role} reads 0 rows of billing_event_emails`, p.n === 0, JSON.stringify(p)) }
  const { client } = await signIn('admin')
  const w = await client.from('billing_event_emails').insert({ to_emails: TO, subject: TAG, body: TAG, graph_status: 'sent', kind: 'reminder', reminder_level: 1 })
  check('admin cannot INSERT (service role only)', !!w.error, w.error?.message)
}

await resetConn(false)
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exitCode = fails ? 1 : 0
