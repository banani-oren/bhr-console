// Repair 82 QA — invoice-mail-search actions contacts / draft_request / delete_test_draft: the REAL handler (bundled) + the REAL
// database ([TEST-R82] rows of 08/2025 only, merchant_norm "[test-r82] …") + a MOCK Microsoft and a MOCK web. Nothing reaches a
// real mailbox or a real site. (The supplier words of the fixtures are Latin: the [test-r82] tag fills termsFor's name slots.) The connection used is a [TEST-R82] row of the TEST admin (deps.connProfileId).
//   needs: seed.mjs create
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import { svc, sql, state, URL_, check, summary } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
const F = (f) => `${root}/supabase/functions/invoice-mail-search/${f}`
writeFileSync(`${tmp}/r82-entry.ts`, [`export { handle } from '${F('handler.ts')}'`, `export { encryptText } from '${F('lib/tokenCrypto.ts')}'`].join('\n') + '\n')
execSync(`npx rolldown "${tmp}/r82-entry.ts" --format esm --platform node -o "${tmp}/r82-h.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r82-h.bundle.mjs`).href + '?t=' + Date.now())

const adminId = state().users.admin.id
const ENC = randomBytes(32).toString('base64')
const CFG = { tenant: 't-test', clientId: 'c-test', clientSecret: 'secret-test', redirectUri: `${URL_}/functions/v1/ms-oauth-callback` }
const T = '[TEST-R82]', MN = (s) => `[test-r82] ${s}`
const orenConnBefore = JSON.stringify((await sql(`select profile_id, md5(coalesce(refresh_token_enc,'')) t, last_used_at, last_error from ms_mail_connections where profile_id <> '${adminId}' order by 1`)).body)
const KEYS = [MN('zagouri lights'), MN('apple.com/bill'), MN('nosite'), MN('webonly'), MN('acmetools'), MN('noreply only')]

async function cleanup() {
  await svc.from('invoice_requests').delete().like('supplier_key', '[test-r82]%')
  await svc.from('supplier_contacts').delete().like('supplier_key', '[test-r82]%')
  await svc.from('finance_movements').delete().like('dedupe_key', 'TEST-R82|%')
  await sql(`delete from ms_mail_connections where profile_id = '${adminId}'`)
}
await cleanup()
const mv = (k, o) => ({ source: o.src ?? 'max', account_ref: o.src === 'bank' ? 'mizrahi-business' : (o.card ?? '9081'), txn_date: o.d, charge_date: o.d, description: `${T} ${o.desc}`, merchant_norm: MN(o.mn), amount: o.a, kind: 'spend', dedupe_key: `TEST-R82|${k}`, reference: o.ref ?? null, original_amount: o.oa ?? null, original_currency: o.oc ?? null })
const ins = await svc.from('finance_movements').insert([
  mv('z1', { d: '2025-08-13', a: '140.00', desc: 'א. זגורי אביזרי תאורה', mn: 'zagouri lights', ref: 'A77' }),
  mv('z2', { d: '2025-08-20', a: '153.00', desc: 'א. זגורי אביזרי תאורה', mn: 'zagouri lights' }),
  mv('z3', { src: 'bank', d: '2025-08-21', a: '500.00', desc: 'א. זגורי אביזרי תאורה', mn: 'zagouri lights' }),
  mv('ap', { d: '2025-08-02', a: '39.90', desc: 'APPLE.COM/BILL', mn: 'apple.com/bill' }),
  mv('ns', { d: '2025-08-05', a: '77.00', desc: 'ספק ללא אתר', mn: 'nosite' }),
  mv('wo', { d: '2025-08-06', a: '88.00', desc: 'ספק אתר', mn: 'webonly' }),
  mv('cb', { d: '2025-08-07', a: '32.90', desc: 'ACMETOOLS', mn: 'acmetools', oa: '9.00', oc: 'USD' }),
  mv('nr', { d: '2025-08-08', a: '60.00', desc: 'NOREPLYCO', mn: 'noreply only' }),
]).select('id, dedupe_key')
if (ins.error) throw new Error(ins.error.message)
const id = Object.fromEntries(ins.data.map((x) => [x.dedupe_key.split('|')[1], x.id]))
await svc.from('ms_mail_connections').insert({ profile_id: adminId, ms_upn: T, refresh_token_enc: await H.encryptText(ENC, 'RT-test'), connected_at: '2020-01-01T00:00:00Z' })

function mock(opt = {}) {
  const calls = []
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  const A = (a, n = '') => ({ emailAddress: { address: a, name: n } })
  const m = (id, subject, from, name, at, o = {}) => ({ id, subject, from: A(from, name), replyTo: (o.reply ?? []).map((x) => A(x)), toRecipients: [A('oren@banani-hr.com')], ccRecipients: (o.cc ?? []).map((x) => A(x)), receivedDateTime: at, hasAttachments: true, bodyPreview: o.preview ?? '' })
  const f = async (url, init = {}) => {
    const u = String(url), method = init.method ?? 'GET'
    calls.push({ url: u, method, body: init.body ? String(init.body) : '' })
    if (u.includes('/oauth2/v2.0/token')) return json({ access_token: 'AT', refresh_token: 'RT-rot-' + calls.length })
    if (u.includes('/me/messages?')) {
      const q = decodeURIComponent(u)
      if (q.includes('zagouri')) return json({ value: [
        m('z-a', 'שאלה על הזמנה', 'support@zagouri.co.il', 'א. זגורי אביזרי תאורה', '2025-06-01T08:00:00Z'),
        m('z-b', 'חשבונית מס 4905', 'noreply@zagouri.co.il', 'א. זגורי אביזרי תאורה', '2025-08-14T08:00:00Z', { reply: ['heshbonot@zagouri.co.il'] }),
        m('z-c', 'RE: הזמנה', 'oren@banani-hr.com', 'Oren', '2025-08-15T08:00:00Z'),
        m('z-d', 'זגורי - מבצע', 'dana@other.co.il', 'Dana', '2025-08-16T08:00:00Z'),
      ] })
      if (q.includes('noreply')) return json({ value: [m('n-a', 'Your invoice', 'no-reply@noreplyco.com', 'NOREPLYCO', '2025-08-09T08:00:00Z')] })
      if (q.includes('webonly')) return json({ value: [m('w-a', 'עדכון', 'no-reply@webonly.co.il', 'ספק אתר', '2025-08-01T08:00:00Z')] })
      if (q.includes('acmetools')) return json({ value: [m('c-a', 'Receipt #1', 'billing@acmetools.com', 'AcmeTools', '2025-08-07T08:00:00Z')] })
      return json({ value: [] })
    }
    if (u.endsWith('/me/messages') && method === 'POST') { if (opt.draftFail) return json({ error: 'x' }, 500); const n = calls.filter((c) => c.url.endsWith('/me/messages') && c.method === 'POST').length; return json({ id: `draft-${n}`, webLink: `https://outlook.office365.com/owa/?ItemID=draft-${n}` }, 201) }
    if (/\/me\/messages\/[^/?]+$/.test(u) && method === 'DELETE') return new Response(null, { status: 204 })
    if (u.startsWith('https://webonly.co.il/') || u.startsWith('https://www.webonly.co.il/')) return new Response('<html><a href="mailto:info@webonly.co.il">x</a> billing@webonly.co.il sales@gmail.com</html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
    if (u.startsWith('https://')) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } })
    return json({ error: 'unexpected ' + u }, 500)
  }
  return { f, calls, posts: () => calls.filter((c) => c.url.endsWith('/me/messages') && c.method === 'POST'), writes: () => calls.filter((c) => c.method !== 'GET' && !c.url.includes('/oauth2/')), sites: () => calls.filter((c) => !c.url.includes('graph.microsoft.com') && !c.url.includes('login.microsoftonline.com')) }
}
const deps = (ms) => ({ admin: svc, f: ms.f, cfg: CFG, encKey: ENC, now: () => new Date(), userId: adminId, trigger: 'manual', connProfileId: adminId, budgetMs: 60000 })
const call = (body, ms) => H.handle(body, deps(ms))

// ── contacts ──
let ms = mock()
let r = await call({ action: 'contacts', supplier_keys: KEYS, preview: true }, ms)
const by = Object.fromEntries((r.json.contacts ?? []).map((c) => [c.supplier_key, c]))
check('contacts ok', r.json.ok === true && r.json.contacts.length === 6, JSON.stringify(r.json).slice(0, 300))
check('READ-ONLY on the mailbox (no POST/DELETE)', ms.writes().length === 0, JSON.stringify(ms.writes()))
check('זגורי → the Reply-To of its invoice mail (no-reply sender never), not support@, not Oren, not an unrelated sender', by[KEYS[0]].channel === 'email' && by[KEYS[0]].address === 'heshbonot@zagouri.co.il' && by[KEYS[0]].source === 'reply_to' && by[KEYS[0]].source_date === '2025-08-14', JSON.stringify(by[KEYS[0]]))
check('Apple → portal with URL + steps, no mailbox search for it', by[KEYS[1]].channel === 'portal' && by[KEYS[1]].url.startsWith('https://') && by[KEYS[1]].steps.length >= 1 && !ms.calls.some((c) => decodeURIComponent(c.url).includes('APPLE')), JSON.stringify(by[KEYS[1]]))
check('nothing anywhere → none (manual)', by[KEYS[2]].channel === 'none' && by[KEYS[2]].source === 'manual')
check('no-reply only → the supplier site (plain fetch, own domain only, billing first)', by[KEYS[3]].channel === 'email' && by[KEYS[3]].address === 'billing@webonly.co.il' && by[KEYS[3]].source === 'web' && by[KEYS[3]].source_detail.startsWith('https://webonly.co.il'), JSON.stringify(by[KEYS[3]]))
check('site requests are https and only on the supplier domain', ms.sites().every((c) => /^https:\/\/(www\.)?(webonly\.co\.il|noreplyco\.com)\//.test(c.url)), JSON.stringify(ms.sites().map((c) => c.url)))
check('AcmeTools (USD) → billing@ invoice sender + foreign', by[KEYS[4]].address === 'billing@acmetools.com' && by[KEYS[4]].foreign_supplier === true)
check('no-reply-only supplier without a site → none (never the no-reply address)', by[KEYS[5]].channel === 'none' && !by[KEYS[5]].address)
check('preview writes nothing', ((await svc.from('supplier_contacts').select('id').like('supplier_key', '[test-r82]%')).data ?? []).length === 0)
r = await call({ action: 'contacts', supplier_keys: KEYS }, mock())
const rows = (await svc.from('supplier_contacts').select('*').like('supplier_key', '[test-r82]%')).data
check('contacts saved (6 rows, last_verified + source)', rows.length === 6 && rows.every((x) => x.last_verified && x.source))
ms = mock()
r = await call({ action: 'contacts', supplier_keys: KEYS }, ms)
check('a fresh saved contact is reused — no Graph search, no site fetch', r.json.contacts.every((c) => c.cached) && !ms.calls.some((c) => c.url.includes('/me/messages?')) && ms.sites().length === 0)
check('bad request: no keys / too many', (await call({ action: 'contacts', supplier_keys: [] }, mock())).json.code === 'bad_request' && (await call({ action: 'contacts', supplier_keys: Array.from({ length: 41 }, (_, i) => 'k' + i) }, mock())).json.code === 'bad_request')

// ── draft_request ──
ms = mock()
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[0], movement_ids: [id.z1, id.z2, id.z3] }] }, ms)
const g0 = r.json.results?.[0]
check('batch draft for one supplier: ONE draft (POST /me/messages), never sendMail', r.json.ok && g0.ok && ms.posts().length === 1 && !ms.calls.some((c) => c.url.includes('sendMail') || c.url.endsWith('/send')), JSON.stringify(r.json))
const body0 = JSON.parse(ms.posts()[0].body)
check('draft: to the found address, Hebrew subject with range + total', body0.toRecipients[0].emailAddress.address === 'heshbonot@zagouri.co.il' && body0.subject === 'בקשה לחשבונית מס — [TEST-R82] א. זגורי אביזרי תאורה — 13/08/2025–21/08/2025 — ₪793', body0.subject)
check('draft body: RTL table with 3 charges, card last 4, bank wording, reply to oren@', body0.body.contentType.toLowerCase() === 'html' && body0.body.content.includes('dir="rtl"') && body0.body.content.includes('המסתיים ב-9081') && body0.body.content.includes('העברה מהבנק') && body0.body.content.includes('oren@banani-hr.com') && (body0.body.content.match(/<tr>/g) ?? []).length >= 4)
check('draft body: business from settings (BANANI HR + עוסק מורשה, not hard-coded)', body0.body.content.includes('BANANI HR') && /עוסק מורשה \d{9}/.test(body0.body.content))
const req0 = (await svc.from('invoice_requests').select('*').eq('id', g0.request_id).single()).data
check('invoice_requests row: drafted, movement ids, web link, graph id', req0.status === 'drafted' && req0.movement_ids.length === 3 && req0.web_link?.includes('ItemID=draft-1') && req0.graph_message_id === 'draft-1' && req0.lang === 'he')
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[0], movement_ids: [id.z1] }] }, mock())
check('double click: a second draft for the same supplier within 30 s is refused', r.json.results[0].code === 'too_soon')
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[1], movement_ids: [id.ap] }] }, mock())
check('portal supplier: no draft', r.json.results[0].code === 'portal')
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[2], movement_ids: [id.ns] }] }, mock())
check('no contact and no typed address: refused', r.json.results[0].code === 'bad_address')
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[2], movement_ids: [id.ns], to: 'no-reply@nosite.co.il' }] }, mock())
check('typed no-reply address: refused', r.json.results[0].code === 'bad_address')
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[2], movement_ids: [id.wo] }] }, mock())
check('a charge of another supplier: refused', r.json.results[0].code === 'bad_movements')
ms = mock()
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[2], movement_ids: [id.ns], to: 'Office@NoSite.co.il' }] }, ms)
const saved = (await svc.from('supplier_contacts').select('*').eq('supplier_key', KEYS[2]).single()).data
check('typed address → draft + remembered as manual', r.json.results[0].ok && saved.address === 'office@nosite.co.il' && saved.source === 'manual' && saved.channel === 'email')
ms = mock()
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[4], movement_ids: [id.cb] }] }, ms)
const b4 = JSON.parse(ms.posts()[0].body)
check('foreign supplier → English draft (LTR, USD original amount)', r.json.results[0].lang === 'en' && b4.subject.startsWith('Tax invoice request — ') && b4.body.content.includes('dir="ltr"') && b4.body.content.includes('9.00 USD'))
ms = mock({ draftFail: true })
r = await call({ action: 'draft_request', groups: [{ supplier_key: KEYS[3], movement_ids: [id.wo] }] }, ms)
const fl = (await svc.from('invoice_requests').select('*').eq('supplier_key', KEYS[3])).data
check('Graph failure → "נכשלה", logged failed, nothing else', r.json.results[0].code === 'draft_failed' && fl.length === 1 && fl[0].status === 'failed' && fl[0].graph_status === 'failed:500')
// test mode: only to Oren
r = await call({ action: 'draft_request', test: true, groups: [{ supplier_key: KEYS[5], movement_ids: [id.nr], to: 'someone@else.com' }] }, mock())
check('test draft to anyone but Oren: refused', r.json.results[0].code === 'test_recipient')
ms = mock()
r = await call({ action: 'draft_request', test: true, groups: [{ supplier_key: KEYS[5], movement_ids: [id.nr], to: 'oren@banani-hr.com' }] }, ms)
const tr = r.json.results[0]
check('test draft: subject starts with [TEST-R82]', tr.ok && tr.subject.startsWith('[TEST-R82] '), JSON.stringify(tr))
r = await call({ action: 'delete_test_draft', request_id: g0.request_id }, mock())
check('delete_test_draft refuses a real (non-test) draft', r.json.code === 'forbidden')
ms = mock()
r = await call({ action: 'delete_test_draft', request_id: tr.request_id }, ms)
check('delete_test_draft deletes the [TEST-R82] draft (DELETE /me/messages/{id})', r.json.ok && ms.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/me/messages/draft-1')))
r = await call({ action: 'draft_request', groups: [] }, mock())
check('bad request: no groups', r.json.code === 'bad_request')

// Oren's real connection row untouched
const orenConnAfter = JSON.stringify((await sql(`select profile_id, md5(coalesce(refresh_token_enc,'')) t, last_used_at, last_error from ms_mail_connections where profile_id <> '${adminId}' order by 1`)).body)
check("Oren's real mail connection untouched", orenConnBefore === orenConnAfter)
await cleanup()
const left = (await sql(`select (select count(*) from finance_movements where dedupe_key like 'TEST-R82|%')::int m, (select count(*) from supplier_contacts where supplier_key like '[test-r82]%')::int c, (select count(*) from invoice_requests where supplier_key like '[test-r82]%')::int q`)).body
check('cleanup: 0 left', JSON.stringify(left) === '[{"m":0,"c":0,"q":0}]', JSON.stringify(left))
summary()
