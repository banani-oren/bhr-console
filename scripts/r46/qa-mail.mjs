// Repair 46 QA — Outlook connection (OAuth start/callback) + send-billing-email, REAL handlers + REAL database + a MOCK Microsoft.
// The mock exists only in this test wiring; the deployed functions can never reach it. NO real e-mail is sent here.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createHash, randomBytes } from 'node:crypto'
import { svc, signIn, makeDeal, getEvent, state, anon, sql, URL_ } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
const F = (fn, f) => `${root}/supabase/functions/${fn}/${f}`
writeFileSync(`${tmp}/r46-mail-entry.ts`, [
  `export { handle as sendHandle } from '${F('send-billing-email', 'handler.ts')}'`,
  `export { startAuth, handleCallback } from '${F('ms-oauth-callback', 'lib/msOauth.ts')}'`,
  `export { encryptText, decryptText, readState, makeState } from '${F('send-billing-email', 'lib/tokenCrypto.ts')}'`,
  `export { chooseVariant, buildBody, defaultUpsell, splitEmails, bodyToHtml, emailSubject } from '${F('send-billing-email', 'lib/billingEmail.ts')}'`,
].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r46-mail-entry.ts" --format esm --platform node -o "${tmp}/r46-mail.bundle.mjs"`, { stdio: 'pipe' })
const M = await import(pathToFileURL(`${tmp}/r46-mail.bundle.mjs`).href + '?t=' + Date.now())

let fails = 0
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const s = state()
const adminId = s.users.admin.id
const ENC = randomBytes(32).toString('base64')          // test-only key (never the production TOKEN_ENC_KEY)
const CFG = { tenant: 'tenant-test', clientId: 'client-test', clientSecret: 'secret-test-xyz', redirectUri: `${URL_}/functions/v1/ms-oauth-callback` }
const PDF = (n) => { const b = new Uint8Array(n); b.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10]); return b }
const b64 = (u8) => Buffer.from(u8).toString('base64')
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())

// ── mock Microsoft ──
function mockMs(opt = {}) {
  const calls = []
  let refreshCount = 0
  const f = async (url, init = {}) => {
    const u = String(url)
    const body = init.body ? String(init.body) : ''
    calls.push({ url: u, method: init.method ?? 'GET', body })
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
    if (u.includes('/oauth2/v2.0/token')) {
      const p = new URLSearchParams(body)
      if (p.get('grant_type') === 'authorization_code') {
        if (opt.tokenFail) return json({ error: 'invalid_grant' }, 400)
        return json({ access_token: 'AT-code', refresh_token: 'RT-initial-secret-value' })
      }
      refreshCount++
      if (opt.invalidGrant) return json({ error: 'invalid_grant' }, 400)
      return json({ access_token: 'AT-' + refreshCount, refresh_token: 'RT-rotated-' + refreshCount })
    }
    if (u.includes('/v1.0/me?')) return json({ userPrincipalName: opt.upn ?? 'oren@banani-hr.com', mail: opt.mail ?? null })
    if (u.endsWith('/me/sendMail')) {
      if (opt.sendThrows) throw new Error('network down')
      return new Response(null, { status: opt.sendStatus ?? 202 })
    }
    return json({ error: 'unexpected ' + u }, 500)
  }
  return { f, calls, sends: () => calls.filter((c) => c.url.endsWith('/me/sendMail')) }
}

async function resetConn(active = true, lastError = null) {
  await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
  if (active) await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: 'oren@banani-hr.com', refresh_token_enc: await M.encryptText(ENC, 'RT-start'), last_error: lastError })
}
const readConn = async () => (await svc.from('ms_mail_connections').select('*').eq('profile_id', adminId).maybeSingle()).data
const counts = async (eventId) => (await svc.from('billing_event_emails').select('id, graph_status, subject, upsell_key, to_emails').eq('billing_event_id', eventId)).data ?? []

console.log('— OAuth start —')
{
  const mock = mockMs()
  const deps = { f: mock.f, admin: svc, cfg: CFG, encKey: ENC, now: () => Date.now() }
  const { url } = await M.startAuth(deps, adminId)
  const u = new URL(url), q = u.searchParams
  check('authorize URL host/path/tenant', u.origin === 'https://login.microsoftonline.com' && u.pathname === '/tenant-test/oauth2/v2.0/authorize', url.slice(0, 90))
  // Repair 68: the CONSENT now also asks for Mail.ReadWrite + Files.Read.All (bank / card sync); mail REFRESH keeps the Repair 46 scopes (scripts/r68/qa-sync.mjs)
  check('scopes = offline_access Mail.Send Mail.ReadWrite Files.Read.All User.Read', q.get('scope') === 'offline_access Mail.Send Mail.ReadWrite Files.Read.All User.Read', q.get('scope'))
  check('client_id + redirect_uri + response_type=code', q.get('client_id') === 'client-test' && q.get('redirect_uri') === CFG.redirectUri && q.get('response_type') === 'code')
  check('prompt=select_account, login_hint=oren@banani-hr.com', q.get('prompt') === 'select_account' && q.get('login_hint') === 'oren@banani-hr.com')
  check('PKCE S256 challenge present', q.get('code_challenge_method') === 'S256' && (q.get('code_challenge') ?? '').length >= 40)
  const st = await M.readState(ENC, q.get('state'), Date.now())
  check('state decrypts: binds the profile id, has verifier + nonce + ≤10 min expiry', st?.pid === adminId && st.cv?.length >= 40 && st.n && st.exp - Date.now() <= 600000 + 2000 && st.exp > Date.now())
  const chal = createHash('sha256').update(st.cv).digest('base64url')
  check('code_challenge == S256(code_verifier in the state)', chal === q.get('code_challenge'))
  check('state never carries the client secret / is not plain JSON', !q.get('state').includes('secret') && !q.get('state').includes('{'))
  check('start made NO call to Microsoft', mock.calls.length === 0)
}

console.log('— OAuth callback —')
{
  const mk = (opt) => { const m = mockMs(opt); return { m, deps: { f: m.f, admin: svc, cfg: CFG, encKey: ENC, now: () => Date.now() } } }
  const fresh = async (deps, pid = adminId) => new URL((await M.startAuth(deps, pid)).url).searchParams.get('state')
  const loc = (l) => new URL(l)
  const reason = (l) => loc(l).searchParams.get('reason')
  await resetConn(false)

  let { m, deps } = mk()
  let l = await M.handleCallback(deps, new URLSearchParams({ code: 'c', state: 'garbage' }))
  check('bad state → ?outlook=error&reason=state, nothing stored, no Microsoft call', l.startsWith('https://app.banani-hr.com/profile?outlook=error') && reason(l) === 'state' && !(await readConn()) && m.calls.length === 0, l)
  const good = await fresh(deps)
  const tampered = good.slice(0, -3) + (good.endsWith('AAA') ? 'BBB' : 'AAA')
  l = await M.handleCallback(deps, new URLSearchParams({ code: 'c', state: tampered }))
  check('tampered state → reason=state', reason(l) === 'state' && !(await readConn()), l)
  l = await M.handleCallback({ ...deps, now: () => Date.now() + 11 * 60000 }, new URLSearchParams({ code: 'c', state: await fresh(deps) }))
  check('expired state (>10 min) → reason=state', reason(l) === 'state' && !(await readConn()), l)
  l = await M.handleCallback(deps, new URLSearchParams({ error: 'access_denied', state: await fresh(deps) }))
  check('Microsoft error param → reason=denied', reason(l) === 'denied')
  l = await M.handleCallback(deps, new URLSearchParams({ code: 'c', state: await fresh(deps, s.users.recruiter.id) }))
  check('state bound to a NON-admin profile → reason=forbidden, nothing stored', reason(l) === 'forbidden' && !(await readConn()), l)

  ;({ m, deps } = mk({ upn: 'someone.else@gmail.com' }))
  l = await M.handleCallback(deps, new URLSearchParams({ code: 'c', state: await fresh(deps) }))
  check('WRONG account (UPN ≠ oren@banani-hr.com) → reason=wrong_account, NOTHING stored', reason(l) === 'wrong_account' && !(await readConn()), l)
  ;({ m, deps } = mk({ tokenFail: true }))
  l = await M.handleCallback(deps, new URLSearchParams({ code: 'c', state: await fresh(deps) }))
  check('token endpoint refuses → reason=token, nothing stored', reason(l) === 'token' && !(await readConn()))

  ;({ m, deps } = mk())
  l = await M.handleCallback(deps, new URLSearchParams({ code: 'good-code', state: await fresh(deps) }))
  check('correct account → https://app.banani-hr.com/profile?outlook=connected', l === 'https://app.banani-hr.com/profile?outlook=connected', l)
  const row = await readConn()
  check('row stored for the admin, ms_upn = oren@banani-hr.com', row?.ms_upn === 'oren@banani-hr.com' && row.profile_id === adminId && row.last_error === null)
  check('refresh token is stored ENCRYPTED (not the plaintext), and decrypts back', row.refresh_token_enc && !row.refresh_token_enc.includes('RT-initial') && (await M.decryptText(ENC, row.refresh_token_enc)) === 'RT-initial-secret-value')
  const tokenCall = m.calls.find((c) => c.url.includes('/token'))
  check('code exchange sent code_verifier + client_secret + redirect_uri', /code_verifier=/.test(tokenCall.body) && /client_secret=secret-test-xyz/.test(tokenCall.body) && /redirect_uri=/.test(tokenCall.body))
  // mail-alias tenant case: UPN differs but the primary mail is Oren's
  await resetConn(false)
  ;({ m, deps } = mk({ upn: 'oren@bananihr.onmicrosoft.com', mail: 'Oren@Banani-HR.com' }))
  l = await M.handleCallback(deps, new URLSearchParams({ code: 'c', state: await fresh(deps) }))
  check('UPN is a tenant alias but primary mail = oren@banani-hr.com → accepted (case-insensitive)', l.endsWith('outlook=connected'))
}

console.log('— send-billing-email (mock Graph, real DB) —')
const dealCtx = async (label, opt = {}) => {
  const d = await makeDeal({ label, fake: true, positionNumber: '1572', candidateNumber: '92966', events: [{ amount: 1000, advance: 1000, status: 'to_bill' }, { amount: 600, status: 'pending' }] })
  const ev = d.events[1]
  const num = String(87000 + Math.floor(Math.random() * 900))
  const path = `${d.clientId}/${num}.pdf`
  if (!opt.noPdf) await svc.storage.from('paperless-invoices').upload(path, PDF(3000), { contentType: 'application/pdf', upsert: true })
  await svc.from('billing_events').update({ invoice_number: num, invoice_date: opt.invoiceDate ?? today, status: 'billed', paperless_issue_status: 'issued', paperless_pdf_path: opt.noPdf ? null : path }).eq('id', ev.id)
  return { id: ev.id, num, d }
}
const dep = (m, nowOffsetMs = 0) => ({ admin: svc, f: m.f, cfg: CFG, encKey: ENC, now: () => new Date(Date.now() + nowOffsetMs), userId: adminId })
const body = (e, o = {}) => ({ event_id: e.id, to: ['test-r46-client@example.com'], body: 'שלום [TEST-R46]\n\nתוכן המייל\nשורה שנייה', upsell_key: null, report_pdf_b64: b64(PDF(5000)), ...o })

{
  await resetConn(true)
  const e = await dealCtx('SEND1')
  let m = mockMs()
  const r = await M.sendHandle({ ...body(e, { upsell_key: 'training', subject: 'EVIL SUBJECT', from: 'x@y.z' }), }, dep(m))
  check('happy path → ok sent+marked', r.json.ok === true && r.json.sent === true && r.json.marked === true, JSON.stringify(r.json))
  const send = m.sends()[0]; const msg = JSON.parse(send.body)
  check('Graph: POST /me/sendMail, saveToSentItems:true', send.method === 'POST' && msg.saveToSentItems === true)
  check(`subject fixed server-side: "BANANI HR | חשבון עסקה ${e.num}" (client "subject" ignored)`, msg.message.subject === `BANANI HR | חשבון עסקה ${e.num}`, msg.message.subject)
  check('HTML body, RTL, escaped', msg.message.body.contentType === 'HTML' && msg.message.body.content.includes('dir="rtl"') && msg.message.body.content.includes('<br>'))
  check('recipient = the chosen address only (no CC/BCC)', msg.message.toRecipients.length === 1 && msg.message.toRecipients[0].emailAddress.address === 'test-r46-client@example.com' && !msg.message.ccRecipients && !msg.message.bccRecipients)
  const att = msg.message.attachments
  check(`2 PDF attachments named "חשבון עסקה ${e.num} - BANANI HR.pdf" and "דוח חיוב - ${e.num}.pdf"`, att.length === 2 && att[0].name === `חשבון עסקה ${e.num} - BANANI HR.pdf` && att[1].name === `דוח חיוב - ${e.num}.pdf` && att.every((a) => a.contentType === 'application/pdf'), JSON.stringify(att.map((a) => a.name)))
  check('attachment bytes are real PDFs; #1 = the STORED Paperless file (3000 bytes), #2 = the uploaded report (5000 bytes)', Buffer.from(att[0].contentBytes, 'base64').length === 3000 && Buffer.from(att[1].contentBytes, 'base64').length === 5000 && Buffer.from(att[0].contentBytes, 'base64').subarray(0, 5).toString() === '%PDF-')
  const ev = await getEvent(e.id)
  check('row: invoice_sent = true, send date = today (Asia/Jerusalem)', ev.invoice_sent === true && ev.invoice_send_date === today, JSON.stringify([ev.invoice_sent, ev.invoice_send_date]))
  check('  invoice_date = today → send_date_is_manual stays false', ev.invoice_send_date_is_manual === false)
  const logs = await counts(e.id)
  check('log row: graph_status sent, upsell_key training, subject, to', logs.length === 1 && logs[0].graph_status === 'sent' && logs[0].upsell_key === 'training' && logs[0].subject === msg.message.subject && logs[0].to_emails[0] === 'test-r46-client@example.com', JSON.stringify(logs))
  const c = await readConn()
  check('refresh token ROTATED (new one stored encrypted), last_used_at set', (await M.decryptText(ENC, c.refresh_token_enc)) === 'RT-rotated-1' && !!c.last_used_at)
  // too soon (double click)
  m = mockMs()
  const r2 = await M.sendHandle(body(e), dep(m))
  check('second click within 30 s → too_soon, Graph NOT called, no 2nd log', r2.json.code === 'too_soon' && m.sends().length === 0 && (await counts(e.id)).length === 1, JSON.stringify(r2.json))
  m = mockMs()
  const r3 = await M.sendHandle(body(e), dep(m, 120000))
  check('deliberate second send later is allowed (2 log rows)', r3.json.ok === true && m.sends().length === 1 && (await counts(e.id)).length === 2, JSON.stringify(r3.json))
}
{
  const e = await dealCtx('SEND-MANUALDATE', { invoiceDate: '2026-12-01' })
  await resetConn(true)
  const m = mockMs()
  const r = await M.sendHandle(body(e), dep(m))
  const ev = await getEvent(e.id)
  check('invoice_date ≠ today → send date = today with send_date_is_manual = true (Repair 36 semantics)', r.json.ok && ev.invoice_send_date === today && ev.invoice_send_date_is_manual === true && ev.invoice_sent === true, JSON.stringify([ev.invoice_send_date, ev.invoice_send_date_is_manual]))
}
{
  console.log('— validation (nothing reaches Graph, nothing logged) —')
  await resetConn(true)
  const e = await dealCtx('VALID')
  const cases = [
    ['no recipients', { to: [] }, 'bad_recipients'],
    ['invalid address', { to: ['not-an-email'] }, 'bad_recipients'],
    ['11 recipients', { to: Array.from({ length: 11 }, (_, i) => `a${i}@example.com`) }, 'bad_recipients'],
    ['empty body', { body: '   ' }, 'bad_body'],
    ['report is not a PDF', { report_pdf_b64: b64(new TextEncoder().encode('hello not a pdf')) }, 'bad_report'],
    ['report > 2 MB', { report_pdf_b64: b64(PDF(2 * 1024 * 1024 + 10)) }, 'bad_report'],
    ['report missing', { report_pdf_b64: undefined }, 'bad_report'],
    ['test prefix with a client address', { subject_prefix: '[TEST-R46] ' }, 'bad_recipients'],
  ]
  for (const [name, o, code] of cases) {
    const m = mockMs()
    const r = await M.sendHandle({ ...body(e), ...o }, dep(m))
    check(`${name} → ${code}`, r.json.ok === false && r.json.code === code && m.calls.length === 0, JSON.stringify(r.json))
  }
  check('  no log rows written for rejected requests', (await counts(e.id)).length === 0)
  check('  row not marked', (await getEvent(e.id)).invoice_sent === false)
  const noPdf = await dealCtx('NOPDF', { noPdf: true })
  const r = await M.sendHandle(body(noPdf), dep(mockMs()))
  check('event without a stored Paperless PDF → no_pdf', r.json.code === 'no_pdf', JSON.stringify(r.json))
  const m2 = mockMs()
  const rt = await M.sendHandle({ ...body(e), to: ['oren@banani-hr.com'], subject_prefix: '[TEST-R46] ' }, dep(m2))
  check('QA exception: to = oren@banani-hr.com only + prefix → subject "[TEST-R46] BANANI HR | …"', rt.json.ok && JSON.parse(m2.sends()[0].body).message.subject === `[TEST-R46] BANANI HR | חשבון עסקה ${e.num}`, JSON.stringify(rt.json))
}
{
  console.log('— connection / Graph failures —')
  const e = await dealCtx('FAIL')
  await resetConn(false)
  let m = mockMs()
  let r = await M.sendHandle(body(e), dep(m))
  check('no connection → not_connected, no Graph call', r.json.code === 'not_connected' && m.calls.length === 0, JSON.stringify(r.json))
  await resetConn(true, 'invalid_grant')
  r = await M.sendHandle(body(e), dep(mockMs()))
  check('connection marked broken → reconnect message', r.json.code === 'reconnect' && r.json.error.includes('החיבור לאאוטלוק פג'), JSON.stringify(r.json))
  await resetConn(true)
  m = mockMs({ invalidGrant: true })
  r = await M.sendHandle(body(e), dep(m))
  check('refresh → invalid_grant: connection marked broken (last_error), no send', r.json.code === 'reconnect' && m.sends().length === 0 && (await readConn()).last_error === 'invalid_grant', JSON.stringify(r.json))
  await resetConn(true)
  m = mockMs({ sendStatus: 500 })
  r = await M.sendHandle(body(e), dep(m))
  const ev = await getEvent(e.id)
  check('Graph 500 → Hebrew error, NOTHING marked, log row failed:500', r.json.ok === false && r.json.code === 'send_failed' && ev.invoice_sent === false && (await counts(e.id)).some((x) => x.graph_status === 'failed:500'), JSON.stringify(r.json))
  check('  no automatic retry (exactly one sendMail call)', m.sends().length === 1)
  m = mockMs({ sendThrows: true })
  r = await M.sendHandle(body(e), dep(m, 5000))
  check('network error during send → send_failed, log failed:network, not marked, one attempt', r.json.code === 'send_failed' && (await counts(e.id)).some((x) => x.graph_status === 'failed:network') && (await getEvent(e.id)).invoice_sent === false && m.sends().length === 1, JSON.stringify(r.json))
}

console.log('— e-mail rules (pure) —')
{
  const ev = (i, adv = 0) => ({ id: 'e' + i, event_index: i, advance_applied: adv, status: 'pending' })
  check('advance → A', M.chooseVariant(ev(1, 1000), [ev(1, 1000), ev(2), ev(3)]) === 'A')
  check('single 100% split → B', M.chooseVariant(ev(1), [ev(1)]) === 'B')
  check('first of two splits → B, last of two → C', M.chooseVariant(ev(2), [ev(1, 500), ev(2), ev(3)]) === 'B' && M.chooseVariant(ev(3), [ev(1, 500), ev(2), ev(3)]) === 'C')
  check('cancelled sibling ignored: 2 live splits where the last is C', M.chooseVariant(ev(3), [ev(1, 5), ev(2), { ...ev(4), status: 'cancelled' }, ev(3)]) === 'C')
  const base = { contact: 'דנה כהן', invoiceNumber: '10183', positionName: 'מנהל תפעול', candidateName: 'ישראל ישראלי', upsell: null }
  const A = M.buildBody({ ...base, variant: 'A' }), B = M.buildBody({ ...base, variant: 'B' }), C = M.buildBody({ ...base, variant: 'C' })
  check('A text: greeting, "מספר 10183 … למשרת מנהל תפעול.", "התחלנו לעבוד, ואעדכן אותך בהתקדמות."', A.startsWith('היי דנה,\n\nמצורפים חשבון עסקה מספר 10183 ודוח חיוב מפורט עבור תהליך הגיוס למשרת מנהל תפעול.\n\nהתחלנו לעבוד, ואעדכן אותך בהתקדמות.\n\nאם יש שאלה'), A)
  check('B text: candidate question replaces the "started working" paragraph', B.includes('איך הולך עם ישראל ישראלי? אשמח לשמוע איך עוברת הקליטה לתפקיד.') && !B.includes('התחלנו לעבוד'))
  check('C text: "החלק האחרון" + "אשמח לשמוע איך הולך עם … ואיך משתלבים בצוות."', C.includes('עבור החלק האחרון של תהליך הגיוס.') && C.includes('אשמח לשמוע איך הולך עם ישראל ישראלי ואיך משתלבים בצוות.') && !C.includes('למשרת'))
  check('signature present in all', [A, B, C].every((t) => t.endsWith('תודה,\nאורן בנני\nBANANI HR | 052-2331135 | oren@banani-hr.com')))
  check('no contact name → "שלום," (not "היי ,")', M.buildBody({ ...base, contact: '  ', variant: 'A' }).startsWith('שלום,\n\n'))
  const withUp = M.buildBody({ ...base, variant: 'A', upsell: 'jobs' })
  check('upsell inserted at {upsell} followed by a blank line; unchecked leaves NO empty line behind', withUp.includes('בהתקדמות.\n\nאם יש עוד משרות שאתם מתכננים') && withUp.includes('התהליך מדויק יותר.\n\nאם יש שאלה') && !/\n\n\n/.test(withUp) && !/\n\n\n/.test(A) && A.includes('בהתקדמות.\n\nאם יש שאלה'))
  check('both upsell texts exact (training)', M.buildBody({ ...base, variant: 'A', upsell: 'training' }).includes('מעבר לגיוס, אני מעביר הדרכות למנהלים ולצוותים שמגייסים בעצמם: איך בונים תהליך ראיון מובנה, איך שואלים את השאלות שבאמת מבחינות בין מועמדים, ואיך מקבלים החלטת גיוס על בסיס שיטה ולא על בסיס תחושת בטן. כל הדרכה נבנית לפי התפקידים והאתגרים אצלכם. אם זה רלוונטי, אשמח לשלוח פרטים.'))
  const now = Date.now(), d = (days) => new Date(now - days * 86400000).toISOString()
  check('no upsell ever → checked, option 1 (משרות נוספות)', JSON.stringify(M.defaultUpsell(null, now)) === '{"checked":true,"key":"jobs"}')
  check('last upsell 59 days ago (jobs) → unchecked, default option = training (the one NOT used)', JSON.stringify(M.defaultUpsell({ key: 'jobs', sentAt: d(59) }, now)) === '{"checked":false,"key":"training"}')
  check('last upsell 61 days ago (training) → checked, default option = jobs', JSON.stringify(M.defaultUpsell({ key: 'training', sentAt: d(61) }, now)) === '{"checked":true,"key":"jobs"}')
  check('recipients split on , ; whitespace and de-duplicated (case-insensitive)', JSON.stringify(M.splitEmails('a@x.com, B@x.com; a@X.com  c@x.com')) === '["a@x.com","B@x.com","c@x.com"]')
  check('HTML escapes markup', !M.bodyToHtml('<script>alert(1)</script> & "x"').includes('<script>'))
}

await svc.from('ms_mail_connections').delete().eq('profile_id', adminId)
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)
