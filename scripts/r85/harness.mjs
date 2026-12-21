// Repair 85 QA — invoice-mail-search auto_search / inbox_scan / inbox_fix / inbox_done + the entry-checks digest: the REAL
// handlers (bundled) + the REAL database ([TEST-R85] rows only: finance_movements 'TEST-R85|…', merchant_norm '[test-r85] …',
// notifications 'TEST-R85-…') + a MOCK Microsoft. Nothing reaches a real mailbox. deps.autoScope limits the automatic run to the
// [TEST-R85] charges (the deployed entry never sets it). The settings timestamps touched by the run are restored at the end.
//   needs: seed.mjs create
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import { svc, sql, state, URL_, check, summary } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
const F = (f) => `${root}/supabase/functions/${f}`
writeFileSync(`${tmp}/r85-entry.ts`, [`export { handle } from '${F('invoice-mail-search/handler.ts')}'`, `export { encryptText } from '${F('invoice-mail-search/lib/tokenCrypto.ts')}'`,
  `export { buildDigest } from '${F('entry-checks/handler.ts')}'`].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r85-entry.ts" --format esm --platform node -o "${tmp}/r85-h.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r85-h.bundle.mjs`).href + '?t=' + Date.now())

const adminId = state().users.admin.id
const ENC = randomBytes(32).toString('base64')
const CFG = { tenant: 't-test', clientId: 'c-test', clientSecret: 'secret-test', redirectUri: `${URL_}/functions/v1/ms-oauth-callback` }
const T = '[TEST-R85]', MN = (s) => `[test-r85] ${s}`
const settingsBefore = (await svc.from('invoice_mail_settings').select('last_auto_search_at, last_mail_scan_at, last_inbox_scan_at, paperless_inbox').limit(1).single()).data
const INBOX = settingsBefore.paperless_inbox
const realBefore = JSON.stringify((await sql(`select (select count(*) from invoice_candidates) c, (select count(*) from invoice_forwards) f, (select md5(string_agg(movement_id::text||status||coalesce(message_id,'')||searched_at::text, ',' order by movement_id)) from invoice_candidates) h`)).body)

async function cleanup() {
  await sql(`delete from paperless_inbox_events where notification_id like 'TEST-R85-%'`)
  await sql(`delete from recon_rule_approvals where supplier_key like '[test-r85]%'`)
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R85|%')
  await sql(`delete from invoice_mail_runs where created_by = '${adminId}'`)
  await sql(`delete from ms_mail_connections where profile_id = '${adminId}'`)
}
await cleanup()
const mv = (k, o) => ({ source: 'max', account_ref: '9081', txn_date: o.d, charge_date: o.d, description: `${T} ${o.desc}`, merchant_norm: MN(o.mn), amount: o.a, kind: 'spend', dedupe_key: `TEST-R85|${k}` })
const ins = await svc.from('finance_movements').insert([
  mv('an', { d: '2026-11-20', a: '335.47', desc: 'ANTHROPIC CLAUDE', mn: 'anthropic' }),
  mv('dr', { d: '2026-11-10', a: '590.00', desc: 'דרושים שקנאי', mn: 'drushim' }),
  mv('aj', { d: '2026-11-15', a: '1180.00', desc: 'ALLJOBS', mn: 'alljobs' }),
]).select('id, dedupe_key')
if (ins.error) throw new Error(ins.error.message)
const id = Object.fromEntries(ins.data.map((x) => [x.dedupe_key.split('|')[1], x.id]))
await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: T, refresh_token_enc: await H.encryptText(ENC, 'RT-test'), connected_at: '2020-01-01T00:00:00Z' })
await svc.from('invoice_mail_settings').update({ last_auto_search_at: null, last_mail_scan_at: null, last_inbox_scan_at: null }).eq('singleton', true)

// ── the mock Microsoft ──
const KB = 1024
const A = (a, n = '') => ({ emailAddress: { address: a, name: n } })
const msg = (mid, subject, from, at, o = {}) => ({ id: mid, subject, from: A(from, o.name ?? ''), toRecipients: [A(o.to ?? 'oren@banani-hr.com')], receivedDateTime: at, hasAttachments: (o.att ?? []).length > 0, bodyPreview: o.preview ?? '', webLink: `https://outlook.test/${mid}`, conversationId: 'c-' + mid })
const ATT = {
  'an-1': [{ id: 'x1', name: 'Receipt-2291.pdf', contentType: 'application/pdf', size: 40 * KB, isInline: false }],
  'dr-1': [{ id: 'x2', name: 'invoice.pdf', contentType: 'application/pdf', size: 50 * KB, isInline: false }],
  'aj-1': [{ id: 'x3', name: 'AllJobs-invoice.pdf', contentType: 'application/pdf', size: 60 * KB, isInline: false }],
  'o-file': [{ id: 'y1', name: 'image001.jpg', contentType: 'image/jpeg', size: 9 * KB, isInline: true }, { id: 'y2', name: 'INV-9.pdf', contentType: 'application/pdf', size: 60 * KB, isInline: false }],
  'o-link': [{ id: 'y3', name: 'logo.png', contentType: 'image/png', size: 5 * KB, isInline: true }],
  'o-img': [{ id: 'y4', name: 'image002.png', contentType: 'image/png', size: 20 * KB, isInline: true }],
}
const TAIL = (who) => `כתובת הדואל ממנה נשלחה ההודעה היא: ${who}\nשימו לב: רק מסמכים מסוג JPG או PDF שגודלם מעל KB70 שאינם מוגנים על ידי סיסמה מתקבלים בשליחת דואר\nלמעבר לרשימת המסמכים הממתינים`
const NOC = (files) => 'שלום,\nהודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים\nהמסמכים הבאים *לא* נקלטו במערכת, כנראה בגלל שהם חתימות או נספחים שלא קשורים:\n' + files.map((f) => `${f} - 9KB`).join('\n') + '\n'
const BODY = {
  'TEST-R85-n1': NOC(['image001.jpg']) + TAIL('supplier@vendor-r85.test'),
  'TEST-R85-n2': 'שלום,\nהודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים\nהמסמכים הבאים זוהו ככפילות ולכן לא עלו בשנית:\nINV-77.pdf\n' + TAIL('oren@banani-hr.com'),
  'TEST-R85-n3': 'שלום,\nהמסמכים הבאים נקלטו בהצלחה במערכת:\nINV-88.pdf\n' + TAIL('billing@ok-r85.test'),
  'TEST-R85-n4': NOC(['logo.png']) + TAIL('billing@linkco-r85.test'),
  'TEST-R85-n5': NOC(['image002.png']) + TAIL('img@imgco-r85.test'),
  'TEST-R85-n6': NOC(['x.png']) + TAIL('ghost@nowhere-r85.test'),
  'o-link': '<p>חשבונית</p><a href="https://portal.linkco-r85.test/invoice/77">לצפייה בחשבונית</a>',
  'o-img': '<p>חשבונית</p><img src="cid:image002.png">', 'o-file': '<p>מצורפת חשבונית</p>',
}
const NOTIF = [
  msg('TEST-R85-n1', 'אף מסמך לא התקבל במערכת', 'notifications@paperless.tax', '2026-12-20T08:00:00Z'),
  msg('TEST-R85-n2', 'אף מסמך לא התקבל במערכת', 'notifications@paperless.tax', '2026-12-20T08:01:00Z'),
  msg('TEST-R85-n3', 'אישור קבלת 1 מסמכים בדואל', 'notifications@paperless.tax', '2026-12-20T08:02:00Z'),
  msg('TEST-R85-n4', 'אף מסמך לא התקבל במערכת', 'notifications@paperless.tax', '2026-12-20T08:03:00Z'),
  msg('TEST-R85-n5', 'אף מסמך לא התקבל במערכת', 'notifications@paperless.tax', '2026-12-20T08:04:00Z'),
  msg('TEST-R85-n6', 'אף מסמך לא התקבל במערכת', 'notifications@paperless.tax', '2026-12-20T08:05:00Z'),
]
function mock() {
  const calls = []
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  const f = async (url, init = {}) => {
    const u = decodeURIComponent(String(url)), method = init.method ?? 'GET'
    calls.push({ url: u, method, body: init.body ? String(init.body) : '' })
    if (u.includes('/oauth2/v2.0/token')) return json({ access_token: 'AT', refresh_token: 'RT-rot-' + calls.length })
    if (u.includes('/mailFolders/sentitems/messages')) return json({ value: [] })
    if (u.includes('/me/messages?')) {
      if (u.includes('from:notifications@paperless.tax')) return json({ value: NOTIF })
      if (u.includes('from:supplier@vendor-r85.test')) return json({ value: [msg('o-file', 'חשבונית 9', 'supplier@vendor-r85.test', '2026-12-20T07:58:00Z', { att: ATT['o-file'] })] })
      if (u.includes('from:billing@linkco-r85.test')) return json({ value: [msg('o-link', 'החשבונית שלך', 'billing@linkco-r85.test', '2026-12-20T08:00:00Z')] })
      if (u.includes('from:img@imgco-r85.test')) return json({ value: [msg('o-img', 'חשבונית', 'img@imgco-r85.test', '2026-12-20T08:02:00Z')] })
      if (/search="hasattachment:true AND received>=[0-9-]+"/.test(u)) return json({ value: [msg('aj-1', 'חשבונית מס AllJobs', 'noreply@alljobs.co.il', '2026-11-16T08:00:00Z', { att: ATT['aj-1'], preview: 'סכום לתשלום 1,180.00 ₪' })] })
      if (/anthropic/i.test(u)) return json({ value: [msg('an-1', 'Your receipt from Anthropic #2291', 'invoice+statements@mail.anthropic.com', '2026-11-20T09:00:00Z', { att: ATT['an-1'], preview: 'Amount paid ₪335.47' })] })
      if (/drushim|שקנאי|דרושים/.test(u)) return json({ value: [msg('dr-1', 'חשבונית דרושים', 'billing@drushim.co.il', '2026-11-11T09:00:00Z', { att: ATT['dr-1'], preview: 'סה"כ 590' })] })
      return json({ value: [] })
    }
    let m
    if ((m = u.match(/\/me\/messages\/([^/?]+)\/attachments\/([^/?]+)$/))) return json({ name: 'INV-9.pdf', contentType: 'application/pdf', contentBytes: Buffer.from('%PDF-1.4 test').toString('base64') })
    if ((m = u.match(/\/me\/messages\/([^/?]+)\/attachments\?/))) return json({ value: ATT[m[1]] ?? [] })
    if ((m = u.match(/\/me\/messages\/([^/?]+)\?\$select=subject,receivedDateTime,body/))) return json({ subject: 's', receivedDateTime: '2026-12-20T08:00:00Z', body: { contentType: 'html', content: (BODY[m[1]] ?? '').replace(/\n/g, '<br>') } })
    if ((m = u.match(/\/me\/messages\/([^/?]+)\/forward$/)) && method === 'POST') return new Response(null, { status: 202 })
    if ((m = u.match(/\/me\/messages\/([^/?]+)\/createReply$/)) && method === 'POST') return json({ id: 'reply-1', webLink: 'https://outlook.test/reply-1', body: { content: '<p>quoted</p>' } }, 201)
    if (u.endsWith('/me/messages/reply-1') && method === 'PATCH') return json({ id: 'reply-1' })
    if (u.endsWith('/me/sendMail') && method === 'POST') return new Response(null, { status: 202 })
    return json({ error: 'unexpected ' + u }, 500)
  }
  const is = (re, meth) => calls.filter((c) => re.test(c.url) && (!meth || c.method === meth))
  return { f, calls, writes: () => calls.filter((c) => c.method !== 'GET' && !c.url.includes('/oauth2/')), forwards: () => is(/\/forward$/, 'POST'), sends: () => is(/\/sendMail$/, 'POST'), replies: () => is(/\/createReply$/, 'POST') }
}
const TEST_IDS = new Set(Object.values(id))
let clock = Date.now()
const deps = (ms) => ({ admin: svc, f: ms.f, cfg: CFG, encKey: ENC, now: () => new Date(clock), userId: adminId, trigger: 'manual', connProfileId: adminId, budgetMs: 100000, autoScope: (m) => TEST_IDS.has(m.id) })
const call = (body, ms) => H.handle(body, deps(ms))
const cand = async (k) => (await svc.from('invoice_candidates').select('*').eq('movement_id', id[k]).maybeSingle()).data

try {
  // ── B: the automatic search ──
  let ms = mock()
  let r = await call({ action: 'auto_search' }, ms)
  check('auto_search on opening the tab (never ran) → runs', r.json.ok && r.json.ran === true && !r.json.error, JSON.stringify(r.json).slice(0, 400))
  check('READ-ONLY on the mailbox without a rule (no forward / send / draft)', ms.writes().length === 0, JSON.stringify(ms.writes()))
  const an = await cand('an'), dr = await cand('dr'), aj = await cand('aj')
  check('Anthropic → found, evidence: supplier domain + exact amount, found_by auto', an?.status === 'found' && an.match_reasons.includes('domain') && an.match_reasons.includes('exact_amount') && an.found_by === 'auto', JSON.stringify(an?.match_reasons))
  check('דרושים → found, amount whole number only → NOT exact', dr?.status === 'found' && !dr.match_reasons.includes('exact_amount'), JSON.stringify(dr?.match_reasons))
  check('AllJobs → attached by the new-mail scan (known supplier domain), found_by scan', aj?.status === 'found' && aj.found_by === 'scan' && aj.message_id === 'aj-1', JSON.stringify(aj))
  const st1 = (await svc.from('invoice_mail_settings').select('last_auto_search_at, last_mail_scan_at').limit(1).single()).data
  check('settings stamped (last_auto_search_at, last_mail_scan_at)', !!st1.last_auto_search_at && !!st1.last_mail_scan_at)
  const run = (await svc.from('invoice_mail_runs').select('*').eq('kind', 'auto').eq('created_by', adminId).order('started_at', { ascending: false }).limit(1)).data[0]
  check('the run is logged (invoice_mail_runs kind auto, ok)', run?.status === 'ok' && run.summary?.autoForward?.rules === 0, JSON.stringify(run?.summary))
  r = await call({ action: 'auto_search' }, mock())
  check('open the tab again at once → not due (6 h)', r.json.ran === false && r.json.why === 'not_due')
  const realAfter = JSON.stringify((await sql(`select (select count(*) from invoice_candidates where movement_id not in ('${Object.values(id).join("','")}')) c, (select count(*) from invoice_forwards) f`)).body)
  check('no real candidate / forward touched', JSON.parse(realAfter)[0].f === JSON.parse(realBefore)[0].f && JSON.parse(realAfter)[0].c === JSON.parse(realBefore)[0].c, realBefore + ' → ' + realAfter)

  // ── B: the approved per-supplier rule ──
  for (const k of ['anthropic', 'drushim']) {
    const a = await svc.from('recon_rule_approvals').insert({ kind: 'auto_forward', supplier_key: MN(k), label: `העבר אוטומטית חשבוניות מ-${T} ${k}`, approved_by: adminId })
    if (a.error) throw new Error(a.error.message)
  }
  const dup = await svc.from('recon_rule_approvals').insert({ kind: 'auto_forward', supplier_key: MN('anthropic'), label: 'x', approved_by: adminId })
  check('one active rule per supplier (unique)', !!dup.error)
  const bad = await svc.from('recon_rule_approvals').insert({ kind: 'auto_forward', label: 'x', approved_by: adminId })
  check('auto_forward without a supplier is refused (CHECK)', !!bad.error)
  ms = mock()
  r = await call({ action: 'auto_search', force: true }, ms)
  const fw = (await svc.from('invoice_forwards').select('*').in('movement_id', Object.values(id))).data
  check('rule on + exact match (supplier + amount ±₪1 + PDF) → forwarded without a click, ONLY to the Paperless inbox', ms.forwards().length === 1 && ms.forwards()[0].url.includes('/an-1/forward') && JSON.parse(ms.forwards()[0].body).toRecipients[0].emailAddress.address === INBOX, JSON.stringify(ms.forwards().map((c) => c.url)))
  check('logged: invoice_forwards auto=true, pending answer', fw.length === 1 && fw[0].movement_id === id.an && fw[0].auto === true && fw[0].result === 'pending' && fw[0].created_by === null, JSON.stringify(fw))
  check('rule on but amount not exact (דרושים) → NOT forwarded', !fw.some((x) => x.movement_id === id.dr))
  check('no rule (AllJobs, exact) → NOT forwarded', !fw.some((x) => x.movement_id === id.aj))
  ms = mock()
  r = await call({ action: 'auto_search', force: true }, ms)
  check('never twice: a second run forwards nothing', ms.forwards().length === 0 && (await svc.from('invoice_forwards').select('id').in('movement_id', Object.values(id))).data.length === 1)
  await svc.from('recon_rule_approvals').update({ revoked_at: new Date().toISOString() }).eq('supplier_key', MN('drushim'))
  check('a rule can be revoked', (await svc.from('recon_rule_approvals').select('id').eq('supplier_key', MN('drushim')).is('revoked_at', null)).data.length === 0)

  // ── the Sunday digest lists the automatic forward ──
  const dg = await H.buildDigest({ db: svc, now: () => new Date(), appUrl: 'https://app.banani-hr.com' })
  check('weekly digest: the automatic forward is listed', dg.mail && dg.autoIds.length >= 1 && dg.mail.html.includes('ANTHROPIC') && dg.mail.subject.includes('הועברו אוטומטית'), dg.mail?.subject)

  // ── C: every Paperless answer ──
  ms = mock()
  r = await call({ action: 'inbox_scan', force: true }, ms)
  check('inbox_scan: 6 answers stored (any sender)', r.json.ok && r.json.added === 6, JSON.stringify(r.json))
  check('inbox_scan is READ-ONLY on the mailbox', ms.writes().length === 0)
  const ev = Object.fromEntries(((await svc.from('paperless_inbox_events').select('*').like('notification_id', 'TEST-R85-%')).data ?? []).map((e) => [e.notification_id.slice(9), e]))
  check('direct supplier rejection → no_document + original sender read from the notification', ev.n1.result === 'no_document' && ev.n1.original_sender === 'supplier@vendor-r85.test')
  check('… original found → "העבר רק את הקובץ" with the real PDF Paperless skipped', ev.n1.original_message_id === 'o-file' && ev.n1.fix_kind === 'forward_file' && ev.n1.fix_detail.attachment === 'INV-9.pdf', JSON.stringify(ev.n1.fix_detail))
  check('duplicate → stored as duplicate (no fix needed)', ev.n2.result === 'duplicate' && ev.n2.fix_kind === null && ev.n2.original_sender === 'oren@banani-hr.com')
  check('ingested → stored as ingested', ev.n3.result === 'ingested' && ev.n3.files.some((f) => f.name === 'INV-88.pdf'))
  check('invoice is a link → "פתח את הקישור להורדה" with the supplier URL', ev.n4.fix_kind === 'open_link' && ev.n4.fix_detail.url === 'https://portal.linkco-r85.test/invoice/77', JSON.stringify(ev.n4.fix_detail))
  check('inline images only → "בקש PDF מהספק"', ev.n5.fix_kind === 'ask_pdf' && ev.n5.fix_detail.why === 'images_only')
  check('original not in the mailbox → not_found', ev.n6.fix_kind === 'not_found')
  r = await call({ action: 'inbox_scan', force: true }, mock())
  check('second scan: nothing new (one row per notification)', r.json.added === 0)
  r = await call({ action: 'inbox_scan' }, mock())
  check('without force within 5 min → skipped', r.json.skipped === true)

  // ── C: the one-click fixes ──
  ms = mock()
  r = await call({ action: 'inbox_fix', event_id: ev.n1.id, kind: 'forward_file' }, ms)
  const sm = ms.sends()[0] && JSON.parse(ms.sends()[0].body)
  check('"העבר רק את הקובץ": ONE new message, only to the Paperless inbox, only that file', r.json.ok && ms.sends().length === 1 && sm.message.toRecipients.length === 1 && sm.message.toRecipients[0].emailAddress.address === INBOX && sm.message.attachments.length === 1 && sm.message.attachments[0].name === 'INV-9.pdf' && !sm.message.ccRecipients, JSON.stringify(r.json))
  const e1 = (await svc.from('paperless_inbox_events').select('*').eq('id', ev.n1.id).single()).data
  check('… event marked done with the result', e1.fix_status === 'done' && e1.fix_result === 'sent:INV-9.pdf' && e1.fix_by === adminId)
  r = await call({ action: 'inbox_fix', event_id: ev.n5.id, kind: 'ask_pdf' }, mock())
  check('double click guard: a second fix within 30 s is refused', r.json.code === 'too_soon')
  clock += 31000
  ms = mock()
  r = await call({ action: 'inbox_fix', event_id: ev.n5.id, kind: 'ask_pdf' }, ms)
  check('"בקש PDF מהספק": a reply DRAFT only (createReply), never sent', r.json.ok && r.json.drafted && ms.replies().length === 1 && ms.sends().length === 0 && ms.writes().every((c) => !/\/send$/.test(c.url)), JSON.stringify(ms.writes().map((c) => c.method + ' ' + c.url)))
  check('… the draft text asks for a PDF (RTL)', ms.writes().some((c) => c.method === 'PATCH' && c.body.includes('PDF') && c.body.includes('dir=\\"rtl\\"')))
  clock += 31000
  r = await call({ action: 'inbox_fix', event_id: ev.n1.id, kind: 'forward_file' }, mock())
  check('a fixed rejection cannot be fixed twice', r.json.code === 'not_open')
  clock += 31000
  r = await call({ action: 'inbox_fix', event_id: ev.n2.id, kind: 'forward_file' }, mock())
  check('a duplicate is not "fixable"', r.json.code === 'not_open')
  r = await call({ action: 'inbox_fix', event_id: ev.n6.id, kind: 'forward_file' }, mock())
  check('no original → refused', r.json.code === 'no_original')
  r = await call({ action: 'inbox_fix', event_id: 'nope', kind: 'forward_file' }, mock())
  check('bad request', r.json.code === 'bad_request')
  r = await call({ action: 'inbox_done', event_id: ev.n4.id, status: 'dismissed' }, mock())
  const e4 = (await svc.from('paperless_inbox_events').select('fix_status').eq('id', ev.n4.id).single()).data
  check('"לא רלוונטי" → dismissed', r.json.ok && e4.fix_status === 'dismissed')
  r = await call({ action: 'inbox_done', event_id: ev.n4.id, status: 'reopen' }, mock())
  check('reopen', (await svc.from('paperless_inbox_events').select('fix_status').eq('id', ev.n4.id).single()).data.fix_status === null)

  // ── RLS: admin SELECT only ──
  const cnt = async (role, table) => {
    const u = state().users[role]
    const { createClient } = await import('@supabase/supabase-js')
    const c = createClient(URL_, process.env.VITE_SUPABASE_ANON_KEY ?? (await import('../r76/lib.mjs')).env.VITE_SUPABASE_ANON_KEY)
    await c.auth.signInWithPassword({ email: u.email, password: u.password })
    const w = await c.from(table).insert(table === 'paperless_inbox_events' ? { notification_id: 'TEST-R85-x', received_at: new Date().toISOString(), result: 'other' } : { recon_view: 'all' })
    const s = await c.from(table).select(table === 'paperless_inbox_events' ? 'id' : 'profile_id').limit(50)
    return { n: (s.data ?? []).length, err: !!s.error, writeErr: !!w.error }
  }
  const ra = await cnt('admin', 'paperless_inbox_events'), rr = await cnt('recruiter', 'paperless_inbox_events'), rm = await cnt('administration', 'paperless_inbox_events')
  check('paperless_inbox_events: admin reads, recruiter/מנהלה read nothing, nobody writes from the browser', ra.n >= 6 && rr.n === 0 && rm.n === 0 && ra.writeErr && rr.writeErr && rm.writeErr, JSON.stringify({ ra, rr, rm }))
  const pa = await cnt('admin', 'recon_user_prefs'), pr = await cnt('recruiter', 'recon_user_prefs')
  check('recon_user_prefs: own row (admin can save the view)', !pa.writeErr && pa.n >= 1, JSON.stringify({ pa, pr }))
} finally {
  await cleanup()
  await sql(`delete from recon_user_prefs where profile_id in ('${Object.values(state().users).map((u) => u.id).join("','")}')`)
  await svc.from('invoice_mail_settings').update({ last_auto_search_at: settingsBefore.last_auto_search_at, last_mail_scan_at: settingsBefore.last_mail_scan_at, last_inbox_scan_at: settingsBefore.last_inbox_scan_at }).eq('singleton', true)
  const left = (await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R85|%') m, (select count(*) from paperless_inbox_events where notification_id like 'TEST-R85-%') e, (select count(*) from recon_rule_approvals where supplier_key like '[test-r85]%') a`)).body[0]
  console.log('cleanup left:', JSON.stringify(left))
}
summary()
