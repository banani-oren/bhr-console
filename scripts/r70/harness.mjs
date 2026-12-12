// Repair 70 QA — invoice-mail-search: the REAL handler (bundled) + the REAL database ([TEST-R70] rows of 03/2025 only) + a
// MOCK Microsoft. The mock exists only in this wiring; the deployed function can never reach it. Nothing reaches Paperless,
// עידית or any real mailbox. The connection used is a [TEST-R70] row of the TEST admin, encrypted with a test-only key
// (deps.connProfileId) — Oren's real connection row is never read or written (asserted by checksum).
//   needs: seed.mjs create + seed-data.mjs create
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomBytes, createHash } from 'node:crypto'
import { svc, sql, state, URL_, check, summary } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
const F = (f) => `${root}/supabase/functions/invoice-mail-search/${f}`
writeFileSync(`${tmp}/r70-entry.ts`, [
  `export { handle, monthState, loadRecon } from '${F('handler.ts')}'`,
  `export { encryptText } from '${F('lib/tokenCrypto.ts')}'`,
  `export * as IM from '${F('lib/invoiceMail.ts')}'`,
].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r70-entry.ts" --format esm --platform node -o "${tmp}/r70-h.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r70-h.bundle.mjs`).href + '?t=' + Date.now())

const s = state()
const adminId = s.users.admin.id
const ENC = randomBytes(32).toString('base64')
const CFG = { tenant: 't-test', clientId: 'c-test', clientSecret: 'secret-test', redirectUri: `${URL_}/functions/v1/ms-oauth-callback` }
const MONTH = '2025-03'
const movs = Object.fromEntries(((await svc.from('finance_movements').select('id, dedupe_key').like('dedupe_key', 'TEST-R70|%')).data).map((m) => [m.dedupe_key.split('|')[1], m.id]))
const orenConnBefore = JSON.stringify((await sql(`select profile_id, md5(coalesce(refresh_token_enc,'')) t, last_used_at, last_error from ms_mail_connections where profile_id <> '${adminId}' order by 1`)).body)

async function resetConn(lastError = null) {
  await sql(`delete from ms_mail_connections where profile_id = '${adminId}'`)
  const { error } = await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: '[TEST-R70]', refresh_token_enc: await H.encryptText(ENC, 'RT-test'), connected_at: '2020-01-01T00:00:00Z', last_error: lastError })
  if (error) throw new Error(error.message)
}
const at = (iso) => () => new Date(iso)
// Thursday 13/03/2025 11:00 Jerusalem = working time; Friday 14/03 14:00 = outside
const THU = '2025-03-13T09:00:00Z', FRI = '2025-03-14T12:00:00Z'

function mockMs(opt = {}) {
  const calls = []
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  const msg = (id, subject, from, name, recv, preview, att = true) => ({ id, subject, from: { emailAddress: { address: from, name } }, receivedDateTime: recv, bodyPreview: preview, hasAttachments: att, webLink: `https://outlook.office365.com/owa/?ItemID=${id}` })
  const f = async (url, init = {}) => {
    const u = String(url), method = init.method ?? 'GET'
    calls.push({ url: u, method, body: init.body ? String(init.body) : '' })
    if (u.includes('/oauth2/v2.0/token')) {
      if (opt.invalidGrant) return json({ error: 'invalid_grant' }, 400)
      if (opt.consent) return json({ error: 'invalid_grant', error_description: 'AADSTS65001 consent' }, 400)
      return json({ access_token: 'AT', refresh_token: 'RT-rot-' + calls.length, scope: 'Mail.ReadWrite Mail.Send' })
    }
    if (u.includes('/me/messages?')) {
      if (opt.searchForbidden) return json({}, 403)
      const q = decodeURIComponent(u)
      // Repair 73 follow-up: the supplier search narrowed to an amount → only messages whose text carries it (the real index also reads PDFs)
      const amtQ = /\(([\d.,]+(?: OR [\d.,]+)*)\) AND hasattachment/.exec(q)
      const out = (arr) => json({ value: amtQ ? arr.filter((m) => amtQ[1].split(' OR ').some((x) => `${m.subject} ${m.bodyPreview}`.includes(x))) : arr })
      if (q.includes('כרטסת') && q.includes('from:')) return out(opt.kartesset ?? [msg('k1', 'כרטסת הוצאות 02/2025', 'idit@example.test', 'עידית', '2025-03-05T08:00:00Z', '', true)])
      if (q.includes('"כרטסת"')) return out([msg('k1', 'כרטסת 02/2025', 'idit@example.test', 'עידית גולריז', '2025-03-05T08:00:00Z', ''), msg('k2', 'RE: כרטסת', 'oren@banani-hr.com', 'Oren', '2025-03-06T08:00:00Z', ''), msg('k3', 'כרטסת', 'other@example.test', 'Other', '2025-02-01T08:00:00Z', '')])
      if (q.includes('anthropic') || q.includes('claude')) return out([
        msg('a-mar10', 'Your receipt from Anthropic, PBC #2045', 'invoice+statements@mail.anthropic.com', 'Anthropic, PBC', '2025-03-10T10:00:00Z', 'Amount paid $90.00 Paid March 10, 2025'),
        msg('a-mar25', 'Your receipt from Anthropic, PBC #2046', 'invoice+statements@mail.anthropic.com', 'Anthropic, PBC', '2025-03-25T10:00:00Z', 'Amount paid $55.00 Paid March 25, 2025'),
        msg('a-news', 'Anthropic newsletter', 'news@anthropic.com', 'Anthropic', '2025-03-11T10:00:00Z', 'News', false),
      ])
      if (q.includes('זיקסטל')) return out([msg('hot-1', 'חשבונית מס חודשית - זיקסטל', 'billing@hot.net.il', 'HOT זיקסטל', '2025-03-13T07:00:00Z', 'מצורפת החשבונית החודשית שלך')])
      return json({ value: [] })
    }
    const am = /\/me\/messages\/([^/]+)\/attachments/.exec(u)
    if (am) {
      const id = decodeURIComponent(am[1])
      const names = { 'a-mar10': ['Invoice-2045.pdf', 'Receipt-2045.pdf'], 'a-mar25': ['Invoice-2046.pdf'], 'hot-1': ['hot_invoice_03_2025.pdf'], k1: ['כרטסת 02-2025.pdf'] }[id] ?? []
      return json({ value: names.map((name) => ({ name, contentType: 'application/pdf', size: 1000 })) })
    }
    if (/\/me\/messages\/[^/]+\/forward$/.test(u)) { if (opt.forwardThrows) throw new Error('net'); return new Response(null, { status: opt.forwardStatus ?? 202 }) }
    if (u.endsWith('/me/messages') && method === 'POST') return opt.draftStatus ? json({ error: 'x' }, opt.draftStatus) : json({ id: 'draft-1', webLink: 'https://outlook.office365.com/owa/?ItemID=draft-1' }, 201)
    if (u.endsWith('/me/sendMail')) { if (opt.sendThrows) throw new Error('net'); return new Response(null, { status: opt.sendStatus ?? 202 }) }
    return json({ error: 'unexpected ' + u }, 500)
  }
  return {
    f, calls,
    writes: () => calls.filter((c) => c.method !== 'GET' && !c.url.includes('/oauth2/')),
    searches: () => calls.filter((c) => c.url.includes('/me/messages?') && !/\(([\d.,]+(?: OR [\d.,]+)*)\) AND hasattachment/.test(decodeURIComponent(c.url))),
    amountSearches: () => calls.filter((c) => c.url.includes('/me/messages?') && /\(([\d.,]+(?: OR [\d.,]+)*)\) AND hasattachment/.test(decodeURIComponent(c.url))),
    forwards: () => calls.filter((c) => c.url.endsWith('/forward')),
  }
}
const deps = (ms, o = {}) => ({ admin: svc, f: ms.f, cfg: CFG, encKey: ENC, now: at(o.now ?? THU), userId: o.cron ? null : adminId, trigger: o.cron ? 'cron' : 'manual', connProfileId: adminId, budgetMs: o.budgetMs ?? 60000, callFn: o.callFn })
const cand = async (k) => (await svc.from('invoice_candidates').select('*').eq('movement_id', movs[k]).maybeSingle()).data
const clearAll = async () => {
  await svc.from('invoice_forwards').delete().in('movement_id', Object.values(movs))
  await svc.from('invoice_candidates').delete().in('movement_id', Object.values(movs))
  await svc.from('invoice_mail_outbox').delete().in('month', [MONTH, '2025-02'])
  await svc.from('invoice_mail_runs').delete().in('month', [MONTH, '2025-02'])
}
const ageForwards = async () => sql(`update invoice_forwards set created_at = created_at - interval '1 minute' where movement_id in (${Object.values(movs).map((i) => `'${i}'`).join(',')})`)
const ageOutbox = async () => sql(`update invoice_mail_outbox set created_at = created_at - interval '1 minute' where month = '${MONTH}'`)

const prevLast = (await svc.from('invoice_mail_settings').select('last_monthly_run_month').single()).data.last_monthly_run_month
await clearAll(); await resetConn()

// ── state before any search ──
{
  const st = await H.monthState(svc, MONTH)
  check('03/2025: the 5 TEST charges are "חסרה חשבונית"', st.missing.length === 5 && Object.values(movs).every((id) => st.missing.some((m) => m.id === id)), String(st.missing.length))
}

// ── A: search ──
let ms = mockMs()
let r = await H.handle({ action: 'search', month: MONTH }, deps(ms))
check('search ok, not partial', r.json.ok === true && r.json.partial === false, JSON.stringify(r.json))
check('mailbox is READ-ONLY during the search (GET only, no forward/draft/send)', ms.writes().length === 0, JSON.stringify(ms.writes().map((c) => c.url)))
check('one search per merchant (5 merchants; the generic bank transfer → by amount)', ms.searches().length === 5, String(ms.searches().length))
check('Repair 73 follow-up: + one amount search only for charges no message shows the amount of (2: HOT, the restaurant — both Claude receipts show $ in the preview)', ms.amountSearches().length === 2, String(ms.amountSearches().length))
const kqls = ms.searches().map((c) => decodeURIComponent(c.url))
check('KQL: attachments only + date window', kqls.every((q) => q.includes('hasattachment:true') && q.includes('received>=') && q.includes('received<=')), kqls[0])
check('KQL: known sender domain for Claude (from:anthropic.com)', kqls.some((q) => q.includes('from:anthropic.com')))
check('KQL: the generic transfer is searched by its amount + invoice words', kqls.some((q) => q.includes('1500.00') && q.includes('חשבונית')))
check('KQL window = txn −30 … +45 (HOT 12/03 → 10/02 … 26/04)', kqls.some((q) => q.includes('זיקסטל') && q.includes('received>=2025-02-10') && q.includes('received<=2025-04-26')))
const c1 = await cand('t1'), c2 = await cand('t2'), c3 = await cand('t3'), c4 = await cand('t4'), c5 = await cand('t5')
check('Claude 10/03 → the 10/03 receipt ($90 found, score 100)', c1?.status === 'found' && c1.message_id === 'a-mar10' && c1.score === 100, JSON.stringify(c1))
check('Claude 25/03 → its own receipt (one-to-one)', c2?.status === 'found' && c2.message_id === 'a-mar25', JSON.stringify(c2))
check('HOT → found without the amount (domain 45 + keyword + pdf + date = 70)', c3?.status === 'found' && c3.score === 70 && c3.message_id === 'hot-1', JSON.stringify(c3))
check('restaurant / transfer → not found', c4?.status === 'not_found' && c5?.status === 'not_found')
check('candidate keeps references only (sender, subject, date, file names, link)', c1.sender === 'invoice+statements@mail.anthropic.com' && /Anthropic/.test(c1.subject) && c1.received_at && c1.attachment_names.join() === 'Invoice-2045.pdf,Receipt-2045.pdf' && /ItemID=a-mar10/.test(c1.web_link))
check('no attachment bytes in the DB (no content column)', !('content' in c1) && !('content_bytes' in c1))
check('summary: missing 5 · found 3 · not found 2', r.json.summary.missing.count === 5 && r.json.summary.found.count === 3 && r.json.summary.notFound.count === 2, JSON.stringify(r.json.summary))
check('summary: found ₪702.96, not found ₪1,569.00', r.json.summary.found.amount === 70296 && r.json.summary.notFound.amount === 156900)
check('summary: VAT at risk of not found = 1,569 × 18/118 = ₪239.34', r.json.summary.vatNotFound === 23934, String(r.json.summary.vatNotFound))
const run1 = (await svc.from('invoice_mail_runs').select('*').eq('month', MONTH).eq('kind', 'search')).data
check('run row: kind search · manual · ok · summary', run1.length === 1 && run1[0].status === 'ok' && run1[0].trigger === 'manual' && run1[0].summary?.found?.count === 3)

// resume: within 2 hours the same groups are not searched again; fresh = searched again
ms = mockMs()
r = await H.handle({ action: 'search', month: MONTH }, deps(ms))
check('second search within 2h: nothing searched again', r.json.ok && ms.searches().length === 0)
ms = mockMs()
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(ms))
check('fresh search: searched again, same result', r.json.ok && ms.searches().length === 5 && r.json.summary.found.count === 3)

// one message ↔ one charge across months: a weaker holder loses it, a stronger holder keeps it
await svc.from('invoice_candidates').update({ status: 'found', message_id: 'hot-1', score: 61, sender: 'x', subject: 'x' }).eq('movement_id', movs.t4)
await svc.from('invoice_candidates').update({ status: 'not_found', message_id: null, score: 0 }).eq('movement_id', movs.t3)
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(mockMs()))
check('a message held by a weaker claim moves to the stronger charge; the other loses it', (await cand('t3'))?.message_id === 'hot-1' && (await cand('t4'))?.status === 'not_found')
await svc.from('invoice_candidates').update({ status: 'found', message_id: 'hot-1', score: 100, sender: 'x', subject: 'x' }).eq('movement_id', movs.t4)
await svc.from('invoice_candidates').update({ status: 'not_found', message_id: null, score: 0 }).eq('movement_id', movs.t3)
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(mockMs()))
check('a stronger holder keeps it: the weaker charge does not get it (never two charges on one message)', (await cand('t3'))?.status === 'not_found')
await svc.from('invoice_candidates').update({ status: 'not_found', message_id: null, score: 0, sender: null, subject: null }).eq('movement_id', movs.t4)
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(mockMs()))
check('back to the base state (HOT found again)', (await cand('t3'))?.message_id === 'hot-1' && r.json.summary.found.count === 3)

// budget: 0 ms → partial, nothing searched
ms = mockMs()
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(ms, { budgetMs: -1 }))
check('time budget exhausted → partial (continues next run)', r.json.ok && r.json.partial === true && ms.searches().length === 0)

// errors
r = await H.handle({ action: 'search', month: 'bad' }, deps(mockMs()))
check('bad month → bad_request', r.json.code === 'bad_request')
await resetConn('invalid_grant')
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(mockMs()))
check('expired connection → "החיבור למיקרוסופט פג — חבר מחדש"', r.json.code === 'reconnect' && /פג/.test(r.json.error))
await resetConn()
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(mockMs({ invalidGrant: true })))
check('invalid_grant on refresh → reconnect + last_error stored', r.json.code === 'reconnect' && (await svc.from('ms_mail_connections').select('last_error').eq('profile_id', adminId).single()).data.last_error === 'invalid_grant')
await resetConn()
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(mockMs({ consent: true })))
check('no consent → needs_consent, last_error untouched', r.json.code === 'needs_consent' && (await svc.from('ms_mail_connections').select('last_error').eq('profile_id', adminId).single()).data.last_error === null)
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(mockMs({ searchForbidden: true })))
check('Graph 403 on search → needs_consent', r.json.code === 'needs_consent')
check('refresh token rotates (stored encrypted, not the mock plain value)', !/RT-rot/.test((await svc.from('ms_mail_connections').select('refresh_token_enc').eq('profile_id', adminId).single()).data.refresh_token_enc))

// ── B: forward ──
await resetConn()
ms = mockMs()
r = await H.handle({ action: 'forward', movement_ids: [movs.t4] }, deps(ms))
check('forward a not-found row → refused, nothing sent', r.json.code === 'not_found' && ms.forwards().length === 0)
r = await H.handle({ action: 'forward', movement_ids: [] }, deps(ms))
check('forward nothing → bad_request', r.json.code === 'bad_request')
r = await H.handle({ action: 'forward', movement_ids: Array.from({ length: 41 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`) }, deps(ms))
check('more than 40 → refused', r.json.code === 'bad_request')
ms = mockMs()
r = await H.handle({ action: 'forward', movement_ids: [movs.t1, movs.t3] }, deps(ms))
check('forward 2 → ok, sent 2', r.json.ok && r.json.sent === 2, JSON.stringify(r.json))
const fw = ms.forwards()
check('Graph POST /me/messages/{id}/forward × 2 — the found message ids', fw.length === 2 && fw[0].url.includes('/a-mar10/forward') && fw[1].url.includes('/hot-1/forward'))
check('recipient = the stored Paperless inbox ONLY, no comment text', fw.every((c) => { const b = JSON.parse(c.body); return b.toRecipients.length === 1 && b.toRecipients[0].emailAddress.address === 'bk_lqwrbl0tjn@mail.paperless.tax' && b.comment === '' }))
const fwRows = (await svc.from('invoice_forwards').select('*').in('movement_id', [movs.t1, movs.t3])).data
check('invoice_forwards: one row per invoice, graph_status sent', fwRows.length === 2 && fwRows.every((x) => x.graph_status === 'sent' && x.to_address === 'bk_lqwrbl0tjn@mail.paperless.tax' && x.created_by === adminId))
ms = mockMs()
r = await H.handle({ action: 'forward', movement_ids: [movs.t2] }, deps(ms))
check('30-second double-click guard', r.json.code === 'too_soon' && ms.forwards().length === 0)
await ageForwards()
r = await H.handle({ action: 'forward', movement_ids: [movs.t1] }, deps(ms))
check('the same invoice is never forwarded twice', r.json.code === 'already_forwarded' && ms.forwards().length === 0)
let st = await H.monthState(svc, MONTH)
check('status: forwarded 2 (→ "הועבר לפייפרלס — ממתין לקליטה"), still counted as missing until the sync', st.forwarded.length === 2 && st.missing.length === 5 && st.found.length === 1)
check('VAT after forward = (missing − forwarded) × 18/118', st.summary.vatAfterForward === Math.round((st.summary.missing.amount - st.summary.forwarded.amount) * 1800 / 11800))
// a forwarded message is never offered to another charge
await svc.from('invoice_candidates').update({ status: 'not_found', message_id: null, score: 0 }).eq('movement_id', movs.t3)
r = await H.handle({ action: 'search', month: MONTH, fresh: true }, deps(mockMs()))
check('after a fresh search the forwarded HOT message is not offered again', (await cand('t3'))?.status === 'not_found' && (await H.monthState(svc, MONTH)).forwarded.length === 2)
// failure: one attempt, logged, no retry
await ageForwards()
ms = mockMs({ forwardStatus: 500 })
r = await H.handle({ action: 'forward', movement_ids: [movs.t2] }, deps(ms))
check('Graph 500 → ok:true with failed 1, one attempt only', r.json.ok && r.json.failed === 1 && ms.forwards().length === 1)
check('the failed forward is logged failed:500 and the row stays "found"', (await svc.from('invoice_forwards').select('graph_status').eq('movement_id', movs.t2)).data[0]?.graph_status === 'failed:500' && (await H.monthState(svc, MONTH)).found.length === 1)
// a bad stored address is never used
await sql(`alter table invoice_mail_settings drop constraint if exists invoice_mail_settings_paperless_inbox_check`)
await sql(`update invoice_mail_settings set paperless_inbox = 'x@evil.example' where singleton`)
await ageForwards()
ms = mockMs()
r = await H.handle({ action: 'forward', movement_ids: [movs.t2] }, deps(ms))
check('a stored address outside *@mail.paperless.tax is refused (even if the DB check were gone)', r.json.code === 'bad_inbox' && ms.forwards().length === 0)
await sql(`update invoice_mail_settings set paperless_inbox = 'bk_lqwrbl0tjn@mail.paperless.tax' where singleton`)
await sql(`alter table invoice_mail_settings add constraint invoice_mail_settings_paperless_inbox_check check (paperless_inbox ~* '^[a-z0-9._-]+@mail\\.paperless\\.tax$')`)
const bad = await sql(`update invoice_mail_settings set paperless_inbox = 'x@evil.example' where singleton`)
check('DB CHECK refuses a non-Paperless inbox', bad.status >= 400, String(bad.status))
const badFwd = await svc.from('invoice_forwards').insert({ movement_id: movs.t2, message_id: 'x', to_address: 'x@evil.example', graph_status: 'sent' })
check('DB CHECK: invoice_forwards.to_address must be *@mail.paperless.tax', !!badFwd.error)

// ── C: עידית ──
ms = mockMs()
r = await H.handle({ action: 'find_idit' }, deps(ms))
check('find_idit: the כרטסת sender (עידית first, Oren excluded)', r.json.ok && r.json.candidates[0].email === 'idit@example.test' && !r.json.candidates.some((c) => c.email === 'oren@banani-hr.com'), JSON.stringify(r.json))
check('find_idit is read-only', ms.writes().length === 0)
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200)]).toString('base64')
r = await H.handle({ action: 'draft_idit', month: MONTH, pdf_b64: PDF }, deps(mockMs()))
check('draft before the address is confirmed → no_idit', r.json.code === 'no_idit')
r = await H.handle({ action: 'set_idit', email: 'not-an-email' }, deps(mockMs()))
check('set_idit validates', r.json.code === 'bad_email')
const prevIdit = (await svc.from('invoice_mail_settings').select('idit_email, idit_name, idit_confirmed_at').single()).data
r = await H.handle({ action: 'set_idit', email: 'IDIT@example.test', name: 'עידית גולריז' }, deps(mockMs()))
check('set_idit stores (lower-case) + confirmed time', r.json.ok && (await svc.from('invoice_mail_settings').select('idit_email, idit_confirmed_at').single()).data.idit_email === 'idit@example.test')
r = await H.handle({ action: 'draft_idit', month: MONTH, pdf_b64: Buffer.from('hello').toString('base64') }, deps(mockMs()))
check('draft with a non-PDF → bad_pdf', r.json.code === 'bad_pdf')
ms = mockMs()
r = await H.handle({ action: 'draft_idit', month: MONTH, pdf_b64: PDF }, deps(ms))
check('draft → ok + webLink', r.json.ok && r.json.drafted && /draft-1/.test(r.json.web_link), JSON.stringify(r.json))
const drafts = ms.calls.filter((c) => c.url.endsWith('/me/messages') && c.method === 'POST')
check('Graph POST /me/messages (a DRAFT) — no sendMail, no forward', drafts.length === 1 && !ms.calls.some((c) => c.url.endsWith('/sendMail') || c.url.endsWith('/forward')))
const dm = JSON.parse(drafts[0].body)
check('draft: to עידית only, subject "BANANI HR | התאמת הוצאות 03/2025"', dm.toRecipients.length === 1 && dm.toRecipients[0].emailAddress.address === 'idit@example.test' && dm.subject === 'BANANI HR | התאמת הוצאות 03/2025')
check('draft: the PDF attached as "התאמת הוצאות 03-2025 - סיכום לעידית.pdf"', dm.attachments.length === 1 && dm.attachments[0].name === 'התאמת הוצאות 03-2025 - סיכום לעידית.pdf' && dm.attachments[0].contentBytes === PDF)
const h = dm.body.content
check('draft body: RTL, totals, VAT before/after', h.startsWith('<div dir="rtl"') && /חיובים עסקיים בחודש/.test(h) && /מע"מ תשומות בסיכון/.test(h) && /אחרי החשבוניות שהועברו היום/.test(h))
check('draft body: "הועברו היום לפייפרלס: 2 חשבוניות" + their table (forwarded on the same Jerusalem day)', /הועברו היום לפייפרלס: 2 חשבוניות/.test(h) && /ANTHROPIC CLAUDE SUB/.test(h) && /הוט זיקסטל/.test(h))
check('draft body: "עדיין חסרות 3 חשבוניות — אני מטפל"', /עדיין חסרות 3 חשבוניות — אני מטפל/.test(h), h.match(/עדיין[^<]*/)?.[0])
check('draft body: כרטסת 02/2025 arrived → only 03/2025 is asked for', /אשמח לכרטסת ההוצאות של 03\/2025/.test(h) && !/אשמח לכרטסת ההוצאות של 02\/2025/.test(h))
const ob = (await svc.from('invoice_mail_outbox').select('*').eq('month', MONTH).eq('kind', 'idit_draft')).data
check('outbox: idit_draft row status drafted + web_link', ob.length === 1 && ob[0].status === 'drafted' && /draft-1/.test(ob[0].web_link))
r = await H.handle({ action: 'draft_idit', month: MONTH, pdf_b64: PDF }, deps(mockMs()))
check('draft 30-second guard', r.json.code === 'too_soon')
await ageOutbox()
r = await H.handle({ action: 'draft_idit', month: MONTH, pdf_b64: PDF }, deps(mockMs({ draftStatus: 500 })))
check('draft failure → Hebrew error + a failed outbox row', r.json.code === 'draft_failed' && (await svc.from('invoice_mail_outbox').select('status').eq('month', MONTH).eq('kind', 'idit_draft').eq('status', 'failed')).data.length === 1)
// a draft on another day: nothing was forwarded "today"
await ageOutbox()
ms = mockMs()
r = await H.handle({ action: 'draft_idit', month: MONTH, pdf_b64: PDF }, deps(ms, { now: '2025-03-20T09:00:00Z' }))
const h2 = JSON.parse(ms.calls.find((c) => c.url.endsWith('/me/messages') && c.method === 'POST').body).body.content
check('draft a week later: no "הועברו היום" section', r.json.ok && !/הועברו היום לפייפרלס/.test(h2))

// ── D: the message to Oren ──
await ageOutbox()
ms = mockMs()
r = await H.handle({ action: 'send_missing', month: MONTH }, deps(ms, { now: THU }))
check('Thursday 11:00 → sent now', r.json.ok && r.json.sent === true, JSON.stringify(r.json))
const sm = ms.calls.filter((c) => c.url.endsWith('/sendMail'))
const smb = JSON.parse(sm[0].body)
check('sendMail once, to oren@banani-hr.com only, saveToSentItems:false', sm.length === 1 && smb.message.toRecipients.length === 1 && smb.message.toRecipients[0].emailAddress.address === 'oren@banani-hr.com' && smb.saveToSentItems === false)
check('subject: "חשבוניות חסרות — 03/2025 (2 · מע"מ בסיכון ₪239)"', smb.message.subject === 'חשבוניות חסרות — 03/2025 (2 · מע"מ בסיכון ₪239)', smb.message.subject)
const mh = smb.message.body.content
check('body: only the NOT found lines (transfer + restaurant; not the found Claude 25/03, not the forwarded)', /העברה באינטרנט/.test(mh) && /מסעדת זיקס/.test(mh) && !/CLAUDE TEAM/.test(mh) && !/CLAUDE SUB/.test(mh))
check('body: sorted by amount (1,500 before 69)', mh.indexOf('העברה באינטרנט') < mh.indexOf('מסעדת זיקס'))
check('body: columns ספק · תאריך · כרטיס/בנק · סכום · קטגוריה · פעולה מוצעת', /ספק<\/th><th[^>]*>תאריך<\/th><th[^>]*>כרטיס\/בנק<\/th><th[^>]*>סכום<\/th><th[^>]*>קטגוריה<\/th><th[^>]*>פעולה מוצעת/.test(mh))
check('body: deep link per line to the row', mh.includes(`rm=2025-03&amp;row=${movs.t5}`) && mh.includes(`row=${movs.t4}`))
check('body: "1 חשבוניות נמצאו במייל — מחכות לאישור שלך" (Claude 25/03 found, not forwarded)', /1 חשבוניות נמצאו במייל — מחכות לאישור שלך להעברה לפייפרלס/.test(mh))
const sent1 = (await svc.from('invoice_mail_outbox').select('*').eq('month', MONTH).eq('kind', 'missing_list')).data
check('outbox: missing_list sent', sent1.length === 1 && sent1[0].status === 'sent' && sent1[0].graph_status === 'sent' && sent1[0].trigger === 'manual')
r = await H.handle({ action: 'send_missing', month: MONTH }, deps(mockMs(), { now: THU }))
check('send 30-second guard', r.json.code === 'too_soon')
await ageOutbox()
ms = mockMs()
r = await H.handle({ action: 'send_missing', month: MONTH }, deps(ms, { now: FRI }))
check('Friday 14:00 → queued to Sunday 16/03/2025 09:00 (nothing sent)', r.json.ok && r.json.queued && H.IM.stampJerusalem(new Date(r.json.send_after)) === '16/03/2025 09:00' && ms.calls.filter((c) => c.url.endsWith('/sendMail')).length === 0, JSON.stringify(r.json))
await ageOutbox()
ms = mockMs({ sendStatus: 500 })
r = await H.handle({ action: 'send_missing', month: MONTH }, deps(ms, { now: '2025-03-20T09:00:00Z' }))
check('send failure → Hebrew error, failed row, one attempt', r.json.ok === false && ms.calls.filter((c) => c.url.endsWith('/sendMail')).length === 1 && (await svc.from('invoice_mail_outbox').select('status').eq('month', MONTH).eq('kind', 'missing_list').eq('status', 'failed')).data.length === 1)

// ── E: the cron tick ──
r = await H.handle({ action: 'tick' }, deps(mockMs()))
check('tick from a user → 403', r.status === 403)
r = await H.handle({ action: 'search', month: MONTH }, deps(mockMs(), { cron: true }))
check('cron may only tick', r.status === 403)
await sql(`update invoice_mail_settings set last_monthly_run_month = '2025-03' where singleton`)
// the queue: Saturday → nothing; Sunday 16/03 09:10 → the queued message goes out once
ms = mockMs()
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: '2025-03-15T09:00:00Z' }))
check('tick on Saturday: the queued message stays queued', r.json.ok && r.json.queue.sent === 0 && ms.calls.filter((c) => c.url.endsWith('/sendMail')).length === 0)
ms = mockMs()
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: '2025-03-16T07:10:00Z' }))
check('tick Sunday 09:10: the queued message is sent once', r.json.queue.sent === 1 && ms.calls.filter((c) => c.url.endsWith('/sendMail')).length === 1, JSON.stringify(r.json))
check('… and marked sent', (await svc.from('invoice_mail_outbox').select('status').eq('month', MONTH).eq('kind', 'missing_list').eq('status', 'sent')).data.length === 2)
ms = mockMs()
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: '2025-03-16T07:20:00Z' }))
check('next tick: nothing sent again', r.json.queue.sent === 0 && ms.calls.filter((c) => c.url.endsWith('/sendMail')).length === 0)

// the monthly run of 04/2025 covers 03/2025: 05/04/2025 is a Saturday → Sunday 06/04/2025 09:30
await sql(`update invoice_mail_settings set last_monthly_run_month = '2025-03' where singleton`)
const calls = []
const callFn = async (name, body) => { calls.push([name, body.action]); return { ok: true, status: 'ok' } }
ms = mockMs()
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: '2025-04-05T08:00:00Z', callFn }))
check('Saturday 05/04 (the 5th): no monthly run', r.json.monthly.started === false && calls.length === 0)
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: '2025-04-06T06:20:00Z', callFn }))
check('Sunday 06/04 09:20: not yet', r.json.monthly.started === false)
await ageOutbox(); await ageForwards()
ms = mockMs()
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: '2025-04-06T06:30:00Z', callFn }))
check('Sunday 06/04 09:30: the monthly run starts and completes (sync → search → notify)', r.json.monthly.started === true && r.json.monthly.status === 'ok', JSON.stringify(r.json))
check('… sync = finance-sync then paperless-expenses', JSON.stringify(calls) === JSON.stringify([['finance-sync', 'sync'], ['paperless-expenses', 'sync']]))
const mrun = (await svc.from('invoice_mail_runs').select('*').eq('kind', 'monthly').eq('month', MONTH)).data
check('… run row: monthly · cron · done · ok · result summary', mrun.length === 1 && mrun[0].step === 'done' && mrun[0].status === 'ok' && mrun[0].summary?.result?.missing?.count === 5)
check('… the message to Oren went out (cron)', (await svc.from('invoice_mail_outbox').select('trigger, status').eq('month', MONTH).eq('kind', 'missing_list').eq('trigger', 'cron')).data[0]?.status === 'sent')
check('… the monthly run never forwards and never drafts', ms.forwards().length === 0 && !ms.calls.some((c) => c.url.endsWith('/me/messages') && c.method === 'POST'))
check('… settings.last_monthly_run_month = 2025-04', (await svc.from('invoice_mail_settings').select('last_monthly_run_month').single()).data.last_monthly_run_month === '2025-04')
r = await H.handle({ action: 'tick' }, deps(mockMs(), { cron: true, now: '2025-04-06T06:40:00Z', callFn }))
check('the run never repeats in the same month', r.json.monthly.started === false)
// expired token: the run still syncs + matches, no message, status ms_expired (→ banner)
await svc.from('invoice_mail_runs').delete().eq('kind', 'monthly').eq('month', MONTH)
await sql(`update invoice_mail_settings set last_monthly_run_month = '2025-03' where singleton`)
await resetConn('invalid_grant')
const calls2 = []
ms = mockMs()
r = await H.handle({ action: 'tick' }, deps(ms, { cron: true, now: '2025-04-06T06:30:00Z', callFn: async (n) => { calls2.push(n); return n === 'finance-sync' ? { ok: false, code: 'reconnect' } : { ok: true } } }))
const mrun2 = (await svc.from('invoice_mail_runs').select('*').eq('kind', 'monthly').eq('month', MONTH)).data[0]
check('expired Microsoft: sync ran, status ms_expired, the match summary is stored, NO message', mrun2?.status === 'ms_expired' && calls2.length === 2 && mrun2.summary?.result?.missing?.count === 5 && ms.calls.filter((c) => c.url.endsWith('/sendMail')).length === 0, JSON.stringify(mrun2))
await resetConn()
// the budget: a partial search keeps the run in "search" for the next tick
await svc.from('invoice_mail_runs').delete().eq('kind', 'monthly').eq('month', MONTH)
await sql(`update invoice_mail_settings set last_monthly_run_month = '2025-03' where singleton`)
r = await H.handle({ action: 'tick' }, deps(mockMs(), { cron: true, now: '2025-04-06T06:30:00Z', callFn, budgetMs: -1 }))
const mrun3 = (await svc.from('invoice_mail_runs').select('*').eq('kind', 'monthly').eq('month', MONTH)).data[0]
check('no time left: the run is created and waits for the next tick (step sync, running)', mrun3?.status === 'running' && mrun3.step === 'sync')
r = await H.handle({ action: 'tick' }, deps(mockMs(), { cron: true, now: '2025-04-06T06:40:00Z', callFn }))
check('the next tick resumes the same run to the end', r.json.monthly.status === 'ok' && (await svc.from('invoice_mail_runs').select('id').eq('kind', 'monthly').eq('month', MONTH)).data.length === 1)

// restore settings
await sql(`update invoice_mail_settings set last_monthly_run_month = ${prevLast ? `'${prevLast}'` : 'null'}, idit_email = ${prevIdit.idit_email ? `'${prevIdit.idit_email}'` : 'null'}, idit_name = ${prevIdit.idit_name ? `'${prevIdit.idit_name}'` : 'null'}, idit_confirmed_at = ${prevIdit.idit_confirmed_at ? `'${prevIdit.idit_confirmed_at}'` : 'null'} where singleton`)
check('settings restored', (await svc.from('invoice_mail_settings').select('last_monthly_run_month, idit_email').single()).data.last_monthly_run_month === prevLast)
await sql(`delete from ms_mail_connections where profile_id = '${adminId}'`)
const orenConnAfter = JSON.stringify((await sql(`select profile_id, md5(coalesce(refresh_token_enc,'')) t, last_used_at, last_error from ms_mail_connections where profile_id <> '${adminId}' order by 1`)).body)
check("Oren's real Microsoft connection untouched (token hash, last_used_at, last_error)", orenConnBefore === orenConnAfter)
await clearAll()
summary()
