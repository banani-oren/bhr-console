// Repair 75 harness: the REAL send-billing-email + send-payment-reminder handlers against the REAL database with a MOCK Microsoft.
// [TEST-R75] clients only. No real e-mail is possible (the mock is only wired here).  Run from App Dev:  node scripts/r75/harness.mjs
import { svc, sql, state, handlers, mockMs, makeEvent, cardOf, setCard, CFG, TAG } from './lib.mjs'
const M = await handlers()
const s = state()
const adminId = s.users.admin.id
let fails = 0, n = 0
const check = (name, cond, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const dep = (m) => ({ admin: svc, f: m.f, cfg: CFG, encKey: s.enc, now: () => new Date(), userId: adminId })
const reportB64 = Buffer.from((() => { const b = new Uint8Array(1500); b.set([0x25, 0x50, 0x44, 0x46, 0x2d]); return b })()).toString('base64')
const inv = (e, o = {}) => ({ event_id: e.id, to: ['test-r75-a@example.com'], body: `שלום ${TAG}`, upsell_key: null, report_pdf_b64: reportB64, ...o })
const rec = (e, o = {}) => ({ kind: 'receipt', event_id: e.id, to: ['test-r75-a@example.com'], body: `שלום ${TAG}`, upsell_key: null, ...o })
const rem = (e, o = {}) => ({ client_id: s.clientId, event_ids: [e.id], to: ['test-r75-a@example.com'], body: `שלום ${TAG}`, level: 1, ...o })
const paperlessSum = async () => (await sql(`select md5(coalesce(string_agg(sid||'|'||coalesce(email,''), ',' order by sid),'')) h from paperless_clients`)).body[0].h
const P0 = await paperlessSum()
const reset = () => setCard(s.clientId, s.cardA)
// the per-client 30-second reminder guard (unchanged) would block back-to-back TEST reminders — clear the TEST client's reminder log first
const clearRemGuard = () => svc.from('billing_event_emails').delete().eq('client_id', s.clientId).eq('kind', 'reminder')

console.log('— invoice: ticked new address saved after 202, unticked not —')
{
  await reset()
  const e = await makeEvent(s.clientId, 'invoice')
  const m = mockMs(202)
  const r = await M.sendHandle(inv(e, { to: ['test-r75-a@example.com', 'NofarH@Client-R75.com', 'keep-oneoff@client-r75.com'], save_to_client: ['NofarH@Client-R75.com'], save_client_id: s.clientId }), dep(m))
  check('sent + marked (unchanged behaviour)', r.json.ok && r.json.sent && r.json.marked === true && !!r.json.send_date, JSON.stringify(r.json))
  check('response reports saved_to_client', JSON.stringify(r.json.saved_to_client) === '["NofarH@Client-R75.com"]', JSON.stringify(r.json))
  check('card = old text + ", NofarH@Client-R75.com" (order + spelling kept)', (await cardOf(s.clientId)) === s.cardA + ', NofarH@Client-R75.com', await cardOf(s.clientId))
  check('unticked one-off address NOT saved', !(await cardOf(s.clientId)).includes('keep-oneoff'))
  check('e-mail went to all three recipients', JSON.parse(m.sends()[0].body).message.toRecipients.length === 3)
  const ev = (await svc.from('billing_events').select('invoice_sent').eq('id', e.id).single()).data
  check('invoice_sent still set', ev.invoice_sent === true)
  const m2 = mockMs(202)
  const r2 = await M.sendHandle(inv(e, { save_to_client: ['x-r75@client-r75.com'], to: ['x-r75@client-r75.com'], save_client_id: s.clientId }), dep(m2))
  check('30-second guard unchanged (too_soon), nothing saved', r2.json.code === 'too_soon' && m2.sends().length === 0 && !(await cardOf(s.clientId)).includes('x-r75'))
}

console.log('— receipt + reminder: saved after 202 —')
{
  await reset()
  const e = await makeEvent(s.clientId, 'receipt')
  const before = (await svc.from('billing_events').select('invoice_sent, invoice_send_date').eq('id', e.id).single()).data
  const r = await M.sendHandle(rec(e, { to: ['new-rcpt@client-r75.com'], save_to_client: ['new-rcpt@client-r75.com'], save_client_id: s.clientId }), dep(mockMs(202)))
  check('receipt: ok, saved', r.json.ok && JSON.stringify(r.json.saved_to_client) === '["new-rcpt@client-r75.com"]' && (await cardOf(s.clientId)).endsWith(', new-rcpt@client-r75.com'), JSON.stringify(r.json))
  const after = (await svc.from('billing_events').select('invoice_sent, invoice_send_date').eq('id', e.id).single()).data
  check('receipt: invoice_sent / invoice_send_date untouched', JSON.stringify(before) === JSON.stringify(after))
  await reset()
  const e2 = await makeEvent(s.clientId, 'reminder')
  const r2 = await M.remindHandle(rem(e2, { to: ['test-r75-a@example.com', 'pay@client-r75.com'], save_to_client: ['pay@client-r75.com'], save_client_id: s.clientId }), dep(mockMs(202)))
  check('reminder: ok, saved', r2.json.ok && r2.json.count === 1 && JSON.stringify(r2.json.saved_to_client) === '["pay@client-r75.com"]' && (await cardOf(s.clientId)) === s.cardA + ', pay@client-r75.com', JSON.stringify(r2.json))
  const { data: logs } = await svc.from('billing_event_emails').select('kind, reminder_level, graph_status').eq('billing_event_id', e2.id)
  check('reminder: log row unchanged (kind reminder, level 1, sent)', logs.length === 1 && logs[0].kind === 'reminder' && logs[0].reminder_level === 1 && logs[0].graph_status === 'sent')
  const m3 = mockMs(202)
  const r3a = await M.remindHandle(rem(e2, { to: ['pay2@client-r75.com'], save_to_client: ['pay2@client-r75.com'] }), dep(m3))
  check('reminder 30-second guard unchanged (too_soon), nothing saved', r3a.json.code === 'too_soon' && m3.sends().length === 0 && !(await cardOf(s.clientId)).includes('pay2@'))
  await clearRemGuard()
  const r3 = await M.remindHandle(rem(e2, { to: ['pay2@client-r75.com'], save_to_client: ['pay2@client-r75.com'] }), dep(mockMs(202)))
  check('reminder without save_client_id → saved on the reminder\'s own client', r3.json.ok && (await cardOf(s.clientId)).endsWith(', pay2@client-r75.com'), JSON.stringify(r3.json))
}

console.log('— nothing saved on a failed send —')
for (const [label, st] of [['Graph 500', 500], ['Graph 403', 403], ['network', 'network']]) {
  await reset()
  const e = await makeEvent(s.clientId, 'invoice')
  const m = mockMs(st)
  const r = await M.sendHandle(inv(e, { to: ['fail-r75@client-r75.com'], save_to_client: ['fail-r75@client-r75.com'], save_client_id: s.clientId }), dep(m))
  check(`invoice ${label}: send_failed, card unchanged`, r.json.ok === false && r.json.code === 'send_failed' && (await cardOf(s.clientId)) === s.cardA, JSON.stringify(r.json))
  const e2 = await makeEvent(s.clientId, 'receipt')
  const r2 = await M.sendHandle(rec(e2, { to: ['fail-r75@client-r75.com'], save_to_client: ['fail-r75@client-r75.com'], save_client_id: s.clientId }), dep(mockMs(st)))
  check(`receipt ${label}: send_failed, card unchanged`, r2.json.code === 'send_failed' && (await cardOf(s.clientId)) === s.cardA, JSON.stringify(r2.json))
  const e3 = await makeEvent(s.clientId, 'reminder')
  await clearRemGuard()
  const r3 = await M.remindHandle(rem(e3, { to: ['fail-r75@client-r75.com'], save_to_client: ['fail-r75@client-r75.com'], save_client_id: s.clientId }), dep(mockMs(st)))
  check(`reminder ${label}: send_failed, card unchanged`, r3.json.code === 'send_failed' && (await cardOf(s.clientId)) === s.cardA, JSON.stringify(r3.json))
}
{
  await reset()
  const e = await makeEvent(s.clientId, 'invoice')
  const r = await M.sendHandle(inv(e, { to: ['nope'], save_to_client: ['nope'], save_client_id: s.clientId }), dep(mockMs(202)))
  check('validation failure (bad address) → nothing sent, nothing saved', r.json.code === 'bad_recipients' && (await cardOf(s.clientId)) === s.cardA)
}

console.log('— the server rejects a client mismatch (before sending) —')
{
  await reset()
  const otherBefore = await cardOf(s.otherClientId)
  const e = await makeEvent(s.clientId, 'invoice')
  const m = mockMs(202)
  const r = await M.sendHandle(inv(e, { to: ['mm@client-r75.com'], save_to_client: ['mm@client-r75.com'], save_client_id: s.otherClientId }), dep(m))
  check('invoice: wrong_client, no e-mail, no card changed', r.json.code === 'wrong_client' && m.sends().length === 0 && (await cardOf(s.clientId)) === s.cardA && (await cardOf(s.otherClientId)) === otherBefore, JSON.stringify(r.json))
  const m0 = mockMs(202)
  const r0 = await M.sendHandle(inv(e, { to: ['mm@client-r75.com'], save_to_client: ['mm@client-r75.com'] }), dep(m0))
  check('invoice: save without save_client_id → wrong_client, no e-mail', r0.json.code === 'wrong_client' && m0.sends().length === 0)
  const e2 = await makeEvent(s.clientId, 'receipt')
  const m2 = mockMs(202)
  const r2 = await M.sendHandle(rec(e2, { to: ['mm@client-r75.com'], save_to_client: ['mm@client-r75.com'], save_client_id: s.otherClientId }), dep(m2))
  check('receipt: wrong_client, no e-mail', r2.json.code === 'wrong_client' && m2.sends().length === 0 && (await cardOf(s.otherClientId)) === otherBefore)
  const e3 = await makeEvent(s.clientId, 'reminder')
  const m3 = mockMs(202)
  const r3 = await M.remindHandle(rem(e3, { to: ['mm@client-r75.com'], save_to_client: ['mm@client-r75.com'], save_client_id: s.otherClientId }), dep(m3))
  check('reminder: wrong_client, no e-mail', r3.json.code === 'wrong_client' && m3.sends().length === 0 && (await cardOf(s.otherClientId)) === otherBefore, JSON.stringify(r3.json))
  const m4 = mockMs(202)
  const r4 = await M.remindHandle(rem(e3, { client_id: s.otherClientId, to: ['mm@client-r75.com'], save_to_client: ['mm@client-r75.com'], save_client_id: s.otherClientId }), dep(m4))
  check('reminder for another client\'s event → wrong_client (existing rule), nothing saved', r4.json.code === 'wrong_client' && m4.sends().length === 0 && (await cardOf(s.otherClientId)) === otherBefore)
}

console.log('— D5 + filters: own addresses, addresses not in "to", duplicates —')
{
  await reset()
  const e = await makeEvent(s.clientId, 'invoice')
  const r = await M.sendHandle(inv(e, { to: ['oren@banani-hr.com', 'bananioren@gmail.com', 'noa@recruiters.co.il'], save_to_client: ['oren@banani-hr.com', 'bananioren@gmail.com', 'noa@recruiters.co.il'], save_client_id: s.clientId }), dep(mockMs(202)))
  check('own addresses: sent, saved_to_client = [], card unchanged', r.json.ok && JSON.stringify(r.json.saved_to_client) === '[]' && (await cardOf(s.clientId)) === s.cardA, JSON.stringify(r.json))
  const e2 = await makeEvent(s.clientId, 'invoice')
  const r2 = await M.sendHandle(inv(e2, { to: ['test-r75-a@example.com'], save_to_client: ['sneaky@client-r75.com'], save_client_id: s.clientId }), dep(mockMs(202)))
  check('address not among the recipients → not saved', r2.json.ok && JSON.stringify(r2.json.saved_to_client) === '[]' && (await cardOf(s.clientId)) === s.cardA)
  const e3 = await makeEvent(s.clientId, 'invoice')
  const r3 = await M.sendHandle(inv(e3, { to: ['test-r75-B@EXAMPLE.com', 'dup@client-r75.com', 'DUP@client-r75.com'], save_to_client: ['test-r75-B@EXAMPLE.com', 'dup@client-r75.com', 'DUP@client-r75.com'], save_client_id: s.clientId }), dep(mockMs(202)))
  check('already on card (case) skipped; duplicate added once', r3.json.ok && JSON.stringify(r3.json.saved_to_client) === '["dup@client-r75.com"]' && (await cardOf(s.clientId)) === s.cardA + ', dup@client-r75.com', JSON.stringify(r3.json) + ' ' + await cardOf(s.clientId))
  const e4 = await makeEvent(s.clientId, 'invoice')
  const r4 = await M.sendHandle(inv(e4), dep(mockMs(202)))
  check('no save request → saved_to_client [], card unchanged from before', r4.json.ok && r4.json.marked && JSON.stringify(r4.json.saved_to_client) === '[]' && (await cardOf(s.clientId)) === s.cardA + ', dup@client-r75.com')
}

console.log('— D4 / D5: never removes; Paperless card e-mail untouched —')
{
  await setCard(s.clientId, 'z@client-r75.com; y@client-r75.com')
  const e = await makeEvent(s.clientId, 'invoice')
  const r = await M.sendHandle(inv(e, { to: ['w@client-r75.com'], save_to_client: ['w@client-r75.com'], save_client_id: s.clientId }), dep(mockMs(202)))
  check('removed prefilled chips (z@, y@ not in "to") stay on the card', r.json.ok && (await cardOf(s.clientId)) === 'z@client-r75.com; y@client-r75.com, w@client-r75.com', await cardOf(s.clientId))
  check('paperless_clients unchanged (checksum)', (await paperlessSum()) === P0)
}
await reset()
console.log(`\n${n - fails}/${n} passed`)
process.exit(fails ? 1 : 0)
