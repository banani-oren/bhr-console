// Repair 73 QA — invoice-mail-search: the REAL handler (bundled) + the REAL database (the [TEST-R70] synthetic rows of 03/2025)
// + a MOCK Microsoft. Covers A (attachment classification, "פתח באתר הספק", already sent to the inbox, forward refusals) and
// B (the notification poller: 3 templates, correlation, read-only, cron sync, 7-day window). Oren's real connection and the
// real forwards of 12/12/2026 are checksummed before/after. Needs: node scripts/r70/seed.mjs create + seed-data.mjs create.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import { svc, sql, state, URL_, check, summary } from '../r70/lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
const F = (f) => `${root}/supabase/functions/invoice-mail-search/${f}`
writeFileSync(`${tmp}/r73-entry.ts`, [`export { handle, monthState } from '${F('handler.ts')}'`, `export { encryptText } from '${F('lib/tokenCrypto.ts')}'`].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r73-entry.ts" --format esm --platform node -o "${tmp}/r73-h.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r73-h.bundle.mjs`).href + '?t=' + Date.now())

const adminId = state().users.admin.id
const ENC = randomBytes(32).toString('base64')
const CFG = { tenant: 't-test', clientId: 'c-test', clientSecret: 'secret-test', redirectUri: `${URL_}/functions/v1/ms-oauth-callback` }
const MONTH = '2025-03'
const THU = '2025-03-13T09:00:00Z'
const INBOX = (await svc.from('invoice_mail_settings').select('paperless_inbox').single()).data.paperless_inbox
const movs = Object.fromEntries(((await svc.from('finance_movements').select('id, dedupe_key').like('dedupe_key', 'TEST-R70|%')).data).map((m) => [m.dedupe_key.split('|')[1], m.id]))
if (Object.keys(movs).length !== 5) throw new Error('run scripts/r70/seed-data.mjs create first')
const snap = async () => JSON.stringify((await sql(`select (select json_agg(x order by x.profile_id) from (select profile_id, md5(coalesce(refresh_token_enc,'')) t, last_used_at, last_error from ms_mail_connections where profile_id <> '${adminId}') x) c,
  (select json_agg(y order by y.id) from (select id, result, result_at, notification_id, attachment_names from invoice_forwards where created_at >= '2026-01-01') y) f`)).body)
const before = await snap()

async function resetConn() {
  await sql(`delete from ms_mail_connections where profile_id = '${adminId}'`)
  const { error } = await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: '[TEST-R73]', refresh_token_enc: await H.encryptText(ENC, 'RT-test'), connected_at: '2020-01-01T00:00:00Z' })
  if (error) throw new Error(error.message)
}
const NOTE_TAIL = '<p>כתובת הדואל ממנה נשלחה ההודעה היא: oren@example.test</p><p>שימו לב: רק מסמכים מסוג JPG או PDF שגודלם מעל KB70 שאינם מוגנים על ידי סיסמה מתקבלים בשליחת דואר</p>'
const NOTES = {
  ingested: (files) => ({ subject: `אישור קבלת ${files.length} מסמכים בדואל`, html: `<p>שלום,</p><p>המסמכים הבאים נקלטו בהצלחה במערכת:</p>${files.map((f) => `<p>${f}</p>`).join('')}${NOTE_TAIL}` }),
  duplicate: (files) => ({ subject: 'אף מסמך לא התקבל במערכת', html: `<p>שלום,</p><p>הודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים</p><p>המסמכים הבאים *לא* נקלטו במערכת, כנראה בגלל שהם חתימות או נספחים שלא קשורים:</p><p>~WRD0000.jpg - 0KB</p><p>המסמכים הבאים זוהו ככפילות ולכן לא עלו בשנית:</p>${files.map((f) => `<p>${f}</p>`).join('')}${NOTE_TAIL}` }),
  no_document: (files) => ({ subject: 'אף מסמך לא התקבל במערכת', html: `<p>שלום,</p><p>הודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים</p><p>המסמכים הבאים *לא* נקלטו במערכת, כנראה בגלל שהם חתימות או נספחים שלא קשורים:</p>${files.map((f) => `<p>${f} - 10KB</p>`).join('')}${NOTE_TAIL}` }),
}
function mockMs(opt = {}) {
  const calls = []
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  const msg = (id, subject, from, name, recv, preview, extra = {}) => ({ id, subject, from: { emailAddress: { address: from, name } }, receivedDateTime: recv, bodyPreview: preview, hasAttachments: true, webLink: `https://outlook.office365.com/owa/?ItemID=${id}`, toRecipients: [{ emailAddress: { address: 'oren@example.test' } }], conversationId: `conv-${id}`, ...extra })
  const notes = opt.notes ?? [] // [{ id, at, kind, files }]
  const META = {
    'a-mar10': [{ name: 'Invoice-2045.pdf', contentType: 'application/pdf', size: 41000, isInline: false }],
    'a-mar25': [{ name: 'Invoice-2046.pdf', contentType: 'application/pdf', size: 39000, isInline: false }, { name: 'image001.jpg', contentType: 'image/jpeg', size: 9000, isInline: true }],
    'hot-1': [{ name: 'hot_logo_banner.png', contentType: 'image/png', size: 8000, isInline: false }, { name: '~WRD0000.jpg', contentType: 'image/jpeg', size: 0, isInline: false }],
    's-1': [{ name: 'Invoice-2045.pdf', contentType: 'application/pdf', size: 41000, isInline: false }],
  }
  const f = async (url, init = {}) => {
    const u = String(url), method = init.method ?? 'GET'
    calls.push({ url: u, method })
    if (u.includes('/oauth2/v2.0/token')) return json({ access_token: 'AT', refresh_token: 'RT-rot-' + calls.length, scope: 'Mail.ReadWrite Mail.Send' })
    if (u.includes('/me/mailFolders/sentitems/messages?')) {
      // Oren sent the 10/03 Anthropic receipt to the Paperless inbox himself on 11/03 (another subject, same conversation)
      return json({ value: [{ ...msg('s-1', 'FW: Your receipt from Anthropic, PBC #2045', 'oren@example.test', 'Oren', '2025-03-11T07:00:00Z', ''), sentDateTime: '2025-03-11T07:00:00Z', toRecipients: [{ emailAddress: { address: INBOX } }], conversationId: 'conv-a-mar10' }] })
    }
    if (u.includes('/me/messages?')) {
      const q = decodeURIComponent(u)
      // amount search (the supplier search narrowed to one amount): the real index also reads the PDF — here 'a-mar25' carries 207.00 in its PDF only
      const amtQ = /\(([\d.,]+(?: OR [\d.,]+)*)\) AND hasattachment/.exec(q)
      if (amtQ) {
        const inPdf = { '207.00': ['a-mar25'] }
        const ids = amtQ[1].split(' OR ').flatMap((x) => inPdf[x] ?? [])
        if (!ids.length) return json({ value: [] })
        return json({ value: ids.map((id) => msg(id, 'Your receipt from Anthropic, PBC #2046', 'invoice+statements@mail.anthropic.com', 'Anthropic, PBC', '2025-03-25T10:00:00Z', 'Amount paid $55.00 Paid March 25, 2025')) })
      }
      if (q.includes('from:notifications@paperless.tax')) return json({ value: notes.map((n) => msg(n.id, NOTES[n.kind](n.files).subject, 'notifications@paperless.tax', 'Paperless', n.at, '', { hasAttachments: false })) })
      if (q.includes('anthropic') || q.includes('claude')) return json({ value: [
        msg('a-mar10', 'Your receipt from Anthropic, PBC #2045', 'invoice+statements@mail.anthropic.com', 'Anthropic, PBC', '2025-03-10T10:00:00Z', 'Amount paid $90.00 Paid March 10, 2025'),
        msg('a-mar25', 'Your receipt from Anthropic, PBC #2046', 'invoice+statements@mail.anthropic.com', 'Anthropic, PBC', '2025-03-25T10:00:00Z', 'Amount paid $55.00 Paid March 25, 2025'),
      ] })
      if (q.includes('זיקסטל')) return json({ value: [msg('hot-1', 'חשבונית מס חודשית - זיקסטל', 'billing@hot.net.il', 'HOT זיקסטל', '2025-03-13T07:00:00Z', 'החשבונית מחכה לך באתר')] })
      return json({ value: [] })
    }
    const am = /\/me\/messages\/([^/?]+)\/attachments/.exec(u)
    if (am) return json({ value: META[decodeURIComponent(am[1])] ?? [] })
    const bm = /\/me\/messages\/([^/?]+)\?\$select=subject,receivedDateTime,body/.exec(u)
    if (bm) {
      const id = decodeURIComponent(bm[1])
      const n = notes.find((x) => x.id === id)
      if (n) { const t = NOTES[n.kind](n.files); return json({ subject: t.subject, receivedDateTime: n.at, body: { contentType: 'html', content: t.html } }) }
      if (id === 'hot-1') return json({ subject: 'x', receivedDateTime: '2025-03-13T07:00:00Z', body: { content: '<p>שלום</p><a href="https://www.hot.net.il/unsubscribe">הסר</a> <a href="https://my.hot.net.il/invoices/view?id=77">לצפייה בחשבונית</a> <a href="https://evil.test/invoice">invoice</a>' } })
      return json({ body: { content: '' } })
    }
    if (/\/me\/messages\/[^/]+\/forward$/.test(u)) return new Response(null, { status: 202 })
    return json({ error: 'unexpected ' + u }, 500)
  }
  return { f, calls, writes: () => calls.filter((c) => c.method !== 'GET' && !c.url.includes('/oauth2/')), forwards: () => calls.filter((c) => c.url.endsWith('/forward')) }
}
const deps = (ms, o = {}) => ({ admin: svc, f: ms.f, cfg: CFG, encKey: ENC, now: () => new Date(o.now ?? THU), userId: o.cron ? null : adminId, trigger: o.cron ? 'cron' : 'manual', connProfileId: adminId, budgetMs: 60000, callFn: o.callFn })
const cand = async (k) => (await svc.from('invoice_candidates').select('*').eq('movement_id', movs[k]).maybeSingle()).data
const fwdOf = async (k) => (await svc.from('invoice_forwards').select('*').eq('movement_id', movs[k]).order('created_at', { ascending: false })).data
const clearAll = async () => {
  await svc.from('invoice_forwards').delete().in('movement_id', Object.values(movs))
  await svc.from('invoice_candidates').delete().in('movement_id', Object.values(movs))
  await svc.from('invoice_mail_runs').delete().in('month', [MONTH, '2025-02'])
}
await clearAll(); await resetConn()

// ── A: search classifies what Paperless can read ──
let ms = mockMs()
let r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(ms))
check('search ok', r.json.ok === true, JSON.stringify(r.json).slice(0, 200))
check('mailbox READ-ONLY during the search (GET only)', ms.writes().length === 0, JSON.stringify(ms.writes()))
check('attachment METADATA listed (name, type, size, inline) — never the bytes', ms.calls.some((c) => /attachments\?\$select=name,contentType,size,isInline/.test(c.url)) && !ms.calls.some((c) => /\/\$value|contentBytes/.test(c.url)))
const c1 = await cand('t1'), c2 = await cand('t2'), c3 = await cand('t3')
check('amount found by the mailbox index (PDF text) counts: 45 domain + 35 amount + 10 + 5 + 10 → 100 (65 without)', c2?.score === 100, String(c2?.score))
check('the amount searches are read-only GETs that keep the supplier term (never an amount alone)', ms.calls.filter((c) => /\) AND hasattachment/.test(decodeURIComponent(c.url)) && /\(\d[\d.,]*( OR [\d.,]+)*\) AND hasattachment/.test(decodeURIComponent(c.url))).every((c) => c.method === 'GET' && !/^\(\d/.test(new URL(c.url).searchParams.get('$search').replace(/^"/, ''))))
check('Claude 25/03: PDF → doc_kind document, forwardable', c2?.status === 'found' && c2.doc_kind === 'document' && !c2.prior_forward_at, JSON.stringify(c2))
check('attachments stored classified (PDF = document, inline image001 = inline)', JSON.stringify(c2.attachments.map((a) => a.kind)) === '["document","inline"]', JSON.stringify(c2.attachments))
check('HOT: only a logo + ~WRD → no_document', c3?.status === 'found' && c3.doc_kind === 'no_document', JSON.stringify(c3))
check('HOT: "פתח באתר הספק" = the supplier-domain invoice link (not unsubscribe, not another domain)', c3.supplier_link === 'https://my.hot.net.il/invoices/view?id=77', c3.supplier_link)
check('body read only for the no-document message', ms.calls.filter((c) => /\$select=subject,receivedDateTime,body/.test(c.url)).length === 1)
check('Claude 10/03: already sent to the Paperless inbox on 11/03 (same conversation) → prior_forward_at', c1?.prior_forward_at?.startsWith('2025-03-11') && /FW:/.test(c1.prior_forward_subject ?? ''), JSON.stringify(c1))
check('Sent Items read once per search (to:<inbox>)', ms.calls.filter((c) => c.url.includes('/mailFolders/sentitems/')).length === 1 && decodeURIComponent(ms.calls.find((c) => c.url.includes('sentitems')).url).includes(`to:${INBOX}`))
const s = r.json.summary
check('summary: found (forwardable) 1 · already 1 · no document 1 · not found 3 (incl. the no-document)', s.found.count === 1 && s.alreadyForwarded.count === 1 && s.noDocument.count === 1 && s.notFound.count === 3, JSON.stringify(s))

// ── A: forward refuses what Paperless cannot read / what was already sent ──
ms = mockMs()
r = await H.handle({ action: 'forward', movement_ids: [movs.t3] }, deps(ms))
check('forward a no-document mail → refused, nothing sent', r.json.code === 'no_document' && ms.forwards().length === 0, JSON.stringify(r.json))
r = await H.handle({ action: 'forward', movement_ids: [movs.t1] }, deps(ms))
check('forward a mail already sent to Paperless → refused, nothing sent', r.json.code === 'prior_forward' && ms.forwards().length === 0, JSON.stringify(r.json))
r = await H.handle({ action: 'forward', movement_ids: [movs.t2, movs.t3] }, deps(ms))
check('a mixed selection is refused as a whole (no partial forward)', r.json.ok === false && ms.forwards().length === 0)
r = await H.handle({ action: 'forward', movement_ids: [movs.t2] }, deps(ms))
const f2 = (await fwdOf('t2'))[0]
check('forward the readable one → sent once, to the inbox only', r.json.ok && r.json.sent === 1 && ms.forwards().length === 1 && f2?.to_address === INBOX, JSON.stringify(r.json))
check('forward row: attachment names stored + result pending', JSON.stringify(f2.attachment_names) === '["Invoice-2046.pdf","image001.jpg"]' && f2.result === 'pending', JSON.stringify(f2))

// ── B: the poller ──
const T0 = Date.parse(THU)
const iso = (min) => new Date(T0 + min * 60000).toISOString()
ms = mockMs()
r = await H.handle({ action: 'feedback' }, deps(ms, { now: iso(1) }))
check('no answer yet → updated 0, still pending, mailbox read-only', r.json.ok && r.json.updated === 0 && r.json.pending === 1 && ms.writes().length === 0, JSON.stringify(r.json))
// an answer to someone else's forward (other file) must not be taken
ms = mockMs({ notes: [{ id: 'n-other', at: iso(1.5), kind: 'ingested', files: ['some-other-invoice.pdf'] }] })
r = await H.handle({ action: 'feedback' }, deps(ms, { now: iso(2) }))
check("an answer naming another file (Oren's own forward) is not taken", r.json.updated === 0 && (await fwdOf('t2'))[0].result === 'pending')
// preview writes nothing
ms = mockMs({ notes: [{ id: 'n1', at: iso(2), kind: 'ingested', files: ['Invoice-2046.pdf'] }] })
r = await H.handle({ action: 'feedback', preview: true }, deps(ms, { now: iso(3) }))
check('preview: parsed + correlated, nothing written', r.json.ok && r.json.notifications.length === 1 && r.json.correlation.length === 1 && (await fwdOf('t2'))[0].result === 'pending')
r = await H.handle({ action: 'feedback' }, deps(ms, { now: iso(3) }))
const f2b = (await fwdOf('t2'))[0]
check('"אישור קבלת 1 מסמכים" → ingested, notification stored', r.json.updated === 1 && r.json.ingested === 1 && f2b.result === 'ingested' && f2b.notification_id === 'n1' && /אישור קבלת/.test(f2b.notification_subject), JSON.stringify(f2b))
check('result_detail: count + files', f2b.result_detail?.count === 1 && f2b.result_detail.files[0].name === 'Invoice-2046.pdf' && f2b.result_detail.files[0].reason === 'received')
check('notifications are only READ (no PATCH / move / delete / mark read)', ms.writes().length === 0 && ms.calls.every((c) => c.method === 'GET' || c.url.includes('/oauth2/')))
check('manual path: no Paperless sync from the server (the browser asks, rate-limit aware)', r.json.sync === null)
ms = mockMs({ notes: [{ id: 'n1', at: iso(2), kind: 'ingested', files: ['Invoice-2046.pdf'] }] })
r = await H.handle({ action: 'feedback' }, deps(ms, { now: iso(4) }))
check('second poll: nothing pending → no Graph call at all', r.json.ok && r.json.pending === 0 && r.json.updated === 0 && ms.calls.length === 0)

// duplicate + no_document + time order (synthetic forwards rows of the TEST movements)
const ins = async (k, names, minutes) => (await svc.from('invoice_forwards').insert({ movement_id: movs[k], message_id: `m-${k}`, to_address: INBOX, subject: `[TEST-R73] ${k}`, graph_status: 'sent', created_at: iso(minutes), attachment_names: names, result: 'pending' }).select('id').single()).data.id
await ins('t3', ['99999.pdf', '~WRD0000.jpg'], 10)
await ins('t4', ['photo-small.jpg'], 10.1)
await ins('t5', [], 10.2)
ms = mockMs({ notes: [
  { id: 'n-dup', at: iso(11), kind: 'duplicate', files: ['99999.pdf'] },
  { id: 'n-nodoc', at: iso(10.5), kind: 'no_document', files: ['photo-small.jpg'] },
  { id: 'n-time', at: iso(12), kind: 'ingested', files: ['unnamed.pdf'] },
] })
r = await H.handle({ action: 'feedback' }, deps(ms, { now: iso(13) }))
const [f3] = await fwdOf('t3'), [f4] = await fwdOf('t4'), [f5] = await fwdOf('t5')
check('"זוהו ככפילות" → duplicate', f3.result === 'duplicate' && f3.notification_id === 'n-dup', JSON.stringify(f3.result_detail))
check('"חתימות או נספחים שלא קשורים" only → no_document', f4.result === 'no_document' && f4.notification_id === 'n-nodoc')
check('a forward without file names → by time order', f5.result === 'ingested' && f5.notification_id === 'n-time')
check('three updated in one poll', r.json.updated === 3, JSON.stringify(r.json))

// cron: pending + ingested → ONE paperless-expenses sync; nothing pending → no Graph call
await svc.from('invoice_forwards').delete().in('movement_id', [movs.t4, movs.t5])
await ins('t4', ['cron-file.pdf'], 20)
const prevLast = (await svc.from('invoice_mail_settings').select('last_monthly_run_month').single()).data.last_monthly_run_month
await sql(`update invoice_mail_settings set last_monthly_run_month = '2025-03' where singleton`) // no monthly run inside the test clock
const fnCalls = []
ms = mockMs({ notes: [{ id: 'n-cron', at: iso(21), kind: 'ingested', files: ['cron-file.pdf'] }] })
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: iso(22), callFn: async (n, b) => { fnCalls.push([n, b.action]); return { ok: true } } }))
check('cron tick reads the answers → ingested', r.json.ok && r.json.feedback?.updated === 1 && (await fwdOf('t4'))[0].result === 'ingested', JSON.stringify(r.json.feedback))
check('cron tick: one paperless-expenses sync after an ingest', JSON.stringify(fnCalls) === '[["paperless-expenses","sync"]]', JSON.stringify(fnCalls))
ms = mockMs()
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: iso(23), callFn: async () => ({ ok: true }) }))
check('cron tick with nothing pending → no Graph call for feedback', r.json.feedback?.pending === 0 && !ms.calls.some((c) => c.url.includes('paperless.tax')))
// 7-day window: an old pending forward is not polled
await svc.from('invoice_forwards').delete().in('movement_id', Object.values(movs))
await ins('t4', ['old.pdf'], -8 * 24 * 60)
ms = mockMs({ notes: [{ id: 'n-old', at: iso(-8 * 24 * 60 + 1), kind: 'ingested', files: ['old.pdf'] }] })
r = await H.handle({ action: 'feedback' }, deps(ms))
check('a forward older than 7 days is not polled', r.json.pending === 0 && (await fwdOf('t4'))[0].result === 'pending' && ms.calls.length === 0)
await sql(`update invoice_mail_settings set last_monthly_run_month = ${prevLast ? `'${prevLast}'` : 'null'} where singleton`)

// ── clean up + nothing real touched ──
await clearAll()
await sql(`delete from ms_mail_connections where profile_id = '${adminId}'`)
check('settings restored', (await svc.from('invoice_mail_settings').select('last_monthly_run_month').single()).data.last_monthly_run_month === prevLast)
check("Oren's real connection + the real 12/12 forwards untouched", (await snap()) === before)
summary()
