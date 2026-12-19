// Repair 82 — unit tests of src/lib/supplierContact.ts (contact ranking, portal list, site contacts, draft builder). Synthetic only.
//   npm run test:supplier-contact
import { M } from './r82/bundle.mjs'
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }
const ok = (name, cond) => check(name, !!cond, true)
const msg = (o) => ({ fromAddress: o.from, replyTo: o.reply ?? [], subject: o.s ?? 'hello', attachmentNames: o.att ?? [], receivedAt: o.at ?? '2026-10-01T08:00:00Z', otherAddresses: o.other ?? [] })

// ── ranking: invoice sender > reply-to > billing@ > support@, never no-reply ──
{
  const r = M.rankContacts([
    msg({ from: 'support@shop.co.il', s: 'שאלה' }),
    msg({ from: 'billing@shop.co.il', s: 'עדכון' }),
    msg({ from: 'noreply@shop.co.il', s: 'חשבונית מס 123', reply: ['service@shop.co.il'] }),
    msg({ from: 'yossi@shop.co.il', s: 'קבלה על התשלום', att: ['receipt.pdf'] }),
  ], { today: '2026-12-19' })
  check('order: invoice sender > reply-to of an invoice mail > billing@ > support@', r.map((x) => [x.address, x.source]), [['yossi@shop.co.il', 'mailbox'], ['service@shop.co.il', 'reply_to'], ['billing@shop.co.il', 'domain'], ['support@shop.co.il', 'domain']])
  ok('no-reply never a candidate', !r.some((x) => x.address.startsWith('noreply')))
}
for (const a of ['noreply@x.com', 'no-reply@x.com', 'do-not-reply@x.com', 'donotreply@x.com', 'invoice-noreply@x.com', 'mailer-daemon@x.com', 'bounce@x.com', 'no_reply@x.com']) check(`isNoReply(${a})`, M.isNoReply(a), true)
for (const a of ['billing@x.com', 'reply@x.com', 'noreen@x.com', 'support@x.com']) check(`not no-reply (${a})`, M.isNoReply(a), false)
{
  const r = M.rankContacts([msg({ from: 'no-reply@vendor.com', s: 'Your invoice', reply: ['billing@vendor.com'] })])
  check('a no-reply invoice mail → its Reply-To (same domain)', r.map((x) => [x.address, x.source]), [['billing@vendor.com', 'reply_to']])
  const r2 = M.rankContacts([msg({ from: 'no-reply@vendor.com', s: 'Your invoice', reply: ['someone@gmail.com'] })])
  check('… a Reply-To on another domain is ignored', r2, [])
  check('supplierDomains: the domain of a no-reply sender (shared platforms excluded)', M.supplierDomains([{ fromAddress: 'no-reply@mail.vendor.com' }, { fromAddress: 'x@stripe.com' }]), ['vendor.com'])
}
{
  const r = M.rankContacts([msg({ from: 'invoices@acme.com', s: 'Invoice #7', at: '2024-11-01T00:00:00Z' }), msg({ from: 'billing@acme.com', s: 'x', at: '2026-11-01T00:00:00Z' })], { today: '2026-12-19' })
  check('an invoice sender older than 12 months loses 10 (still above billing@)', r.map((x) => [x.address, x.score]), [['invoices@acme.com', 80], ['billing@acme.com', 70]])
  check('only the given domains', M.rankContacts([msg({ from: 'a@other.com', s: 'invoice' })], { domains: ['acme.com'] }), [])
  check('our own domain is never the supplier', M.rankContacts([msg({ from: 'oren@banani-hr.com', s: 'FW: invoice' })]), [])
  check('cc on the same domain with billing@ counts', M.rankContacts([msg({ from: 'dana@acme.com', s: 'x', other: ['accounts@acme.com', 'billing@other.com'] })]).map((x) => x.address), ['accounts@acme.com', 'dana@acme.com'])
}
check('baseDomain co.il', [M.baseDomain('mail.shop.co.il'), M.baseDomain('a.b.vendor.com'), M.baseDomain('vendor.com')], ['shop.co.il', 'vendor.com', 'vendor.com'])

// ── portal list ──
for (const [t, name] of [['APPLE.COM/BILL', 'Apple'], ['MICROSOFT*365', 'Microsoft'], ['linkedin premium', 'LinkedIn'], ['GOOGLE*WORKSPACE', 'Google'], ['OPENAI *CHATGPT SUBSCR', 'OpenAI'], ['ANTHROPIC* CLAUDE SUB', 'Anthropic'], ['WOLT', 'Wolt'], ['איקאה נתניה', 'IKEA'], ['KSP', 'KSP'], ['FACEBK *ADS', null], ['facebook ads', 'Meta'], ['AMAZON MKTPL', 'Amazon'], ['BUNNY.NET', 'bunny.net'], ['PERPLEXITY.AI', 'Perplexity'], ['telegram messenger', 'Telegram']]) check(`portal: ${t}`, M.portalFor(t)?.name ?? null, name)
check('portal: an ordinary Israeli supplier → none', M.portalFor('א זגורי אביזרי תאורה בע"מ'), null)
{
  const c = M.chooseContact({ supplier_key: 'k', supplier_name: 'APPLE.COM/BILL', text: 'apple.com/bill', ranked: [{ address: 'x@apple.com', source: 'mailbox', detail: 'd', date: '2026-01-01', score: 90 }], foreign: true })
  check('portal beats a mailbox address (no e-mail to a self-service supplier)', [c.channel, c.url?.startsWith('https://'), c.steps?.length > 0, c.address ?? null], ['portal', true, true, null])
  const n = M.chooseContact({ supplier_key: 'k', supplier_name: 'ספק', text: 'ספק', ranked: [], web: [], foreign: false })
  check('nothing found → none (manual)', [n.channel, n.source], ['none', 'manual'])
  const w = M.chooseContact({ supplier_key: 'k', supplier_name: 'ספק', text: 'ספק', ranked: [], web: [{ address: 'billing@spk.co.il', score: 65, url: 'https://spk.co.il/contact' }], foreign: false })
  check('web contact with its page as the source', [w.channel, w.address, w.source, M.contactSourceText(w)], ['email', 'billing@spk.co.il', 'web', 'מהאתר: https://spk.co.il/contact'])
  check('source text: mailbox with date', M.contactSourceText({ source: 'mailbox', source_date: '2026-03-05' }), 'נמצא במייל מ-05/03/2026')
}
// ── site contacts ──
{
  const html = '<a href="mailto:Billing@Spk.co.il">כתבו לנו</a> info@spk.co.il · no-reply@spk.co.il · other@gmail.com · sales&#64;spk.co.il'
  check('site: only own-domain addresses, billing first, no no-reply', M.siteContacts(html, 'spk.co.il').map((x) => x.address), ['billing@spk.co.il', 'info@spk.co.il', 'sales@spk.co.il'])
  ok('site pages are https', M.sitePages('spk.co.il').every((u) => u.startsWith('https://')))
}
// ── foreign ──
check('foreign: currency', M.isForeignSupplier({ name: 'א ב', currency: 'USD' }), true)
check('foreign: Latin name + .com domain', M.isForeignSupplier({ name: 'CalendarBridge', address: 'billing@calendarbridge.com' }), true)
check('not foreign: .co.il', M.isForeignSupplier({ name: 'HOT', address: 'service@hot.net.il' }), false)
check('not foreign: Hebrew name', M.isForeignSupplier({ name: 'סלקום', address: 'x@cellcom.com' }), false)

// ── draft builder ──
const biz = { name: 'BANANI HR', taxId: '000000000' }
{
  const d = { supplier: 'א. זגורי אביזרי תאורה', lines: [{ date: '2026-11-13', amount: 14000, payer: 'card', card4: '9001', reference: 'A77' }], business: biz, replyTo: 'oren@banani-hr.com', lang: 'he' }
  check('subject (Hebrew, one charge)', M.requestSubject(d), 'בקשה לחשבונית מס — א. זגורי אביזרי תאורה — 13/11/2026 — ₪140')
  const h = M.requestHtml(d)
  ok('body: RTL wrapper', h.startsWith('<div dir="rtl"'))
  ok('body: who we are + עוסק מורשה from settings', h.includes('אני אורן מ-BANANI HR (עוסק מורשה 000000000)'))
  ok('body: date, amount, last 4, reference', h.includes('13/11/2026') && h.includes('₪140') && h.includes('המסתיים ב-9001') && h.includes('אסמכתא A77'))
  ok('body: what we need + where to send', h.includes('חשבונית מס/קבלה') && h.includes('oren@banani-hr.com'))
  ok('body: no table for one charge', !h.includes('<table'))
  ok('body: no emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(h))
  ok('body: only simple tags', [...h.matchAll(/<([a-z]+)/g)].every((m) => ['div', 'p', 'br', 'b', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'].includes(m[1])))
  const nt = M.requestHtml({ ...d, business: { name: 'BANANI HR', taxId: null } })
  ok('no business number in settings → the line without it', nt.includes('אני אורן מ-BANANI HR.') && !nt.includes('עוסק מורשה'))
  ok('escaping', M.requestHtml({ ...d, lines: [{ ...d.lines[0], reference: '<x>' }] }).includes('&lt;x&gt;'))
}
{
  const lines = [{ date: '2026-11-20', amount: 9984, payer: 'card', card4: '9002' }, { date: '2026-10-28', amount: 9984, payer: 'card', card4: '9002' }, { date: '2026-11-03', amount: 50000, payer: 'bank' }]
  const d = { supplier: 'סלקום', lines, business: biz, replyTo: 'oren@banani-hr.com', lang: 'he' }
  check('batch subject: date range + total', M.requestSubject(d), 'בקשה לחשבונית מס — סלקום — 28/10/2026–20/11/2026 — ₪699.68')
  const h = M.requestHtml(d)
  ok('batch body: a table with every charge (sorted by date) + total', h.includes('<table') && h.indexOf('28/10/2026') < h.indexOf('03/11/2026') && h.indexOf('03/11/2026') < h.indexOf('20/11/2026') && h.includes('₪699.68'))
  ok('batch body: "3 החיובים האלה" + bank wording', h.includes('על 3 החיובים האלה') && h.includes('העברה מהבנק'))
}
{
  const d = { supplier: 'CalendarBridge', lines: [{ date: '2026-11-02', amount: 3290, payer: 'card', card4: '9003', currency: 'USD', original_amount: 900 }], business: biz, replyTo: 'oren@banani-hr.com', lang: 'en' }
  check('subject (English)', M.requestSubject(d), 'Tax invoice request — CalendarBridge — 02/11/2026 — ₪32.90')
  const h = M.requestHtml(d)
  ok('English body: LTR, VAT no., amount + original currency, card, reply address', h.startsWith('<div dir="ltr"') && h.includes('Israeli VAT no. 000000000') && h.includes('₪32.90 (9.00 USD)') && h.includes('card ending 9003') && h.includes('send it to oren@banani-hr.com'))
  ok('English body: no Hebrew', !/[א-ת]/.test(h))
}
check('shekel formatting', [M.shekel(14000), M.shekel(69968), M.shekel(5), M.shekel(123456789)], ['₪140', '₪699.68', '₪0.05', '₪1,234,567.89'])

// ── the mailbox query + sender filter ──
check('contactKql: names OR domains, 24 months back', M.contactKql({ names: ['זגורי', 'תאורה'], domains: ['zag.co.il'] }, '2026-12-19'), '("זגורי" OR "תאורה" OR from:zag.co.il) AND received>=2024-12-19')
check('contactKql: nothing to search → null', M.contactKql({ names: [], domains: [] }, '2026-12-19'), null)
check('sender: known domain', M.senderMatches({ fromAddress: 'service@hot-info.net.il', fromName: 'x' }, { names: [], domains: ['hot-info.net.il'] }), true)
check('sender: name word in the display name', M.senderMatches({ fromAddress: 'office@zz.co.il', fromName: 'א. זגורי אביזרי תאורה' }, { names: ['זגורי'], domains: [] }), true)
check('sender: Oren himself is never the supplier', M.senderMatches({ fromAddress: 'oren@banani-hr.com', fromName: 'זגורי' }, { names: ['זגורי'], domains: [] }), false)
check('sender: only the FIRST (identifying) word counts — "ביטוח" of הראל does not match a Migdal mail', M.senderMatches({ fromAddress: 'entdist@migdal.co.il', fromName: 'מגדל ביטוח' }, { names: ['הראל', 'ביטוח', 'בריאות'], domains: [] }), false)
check('sender: … the first word does', M.senderMatches({ fromAddress: 'service@harel-group.co.il', fromName: 'הראל ביטוח' }, { names: ['הראל', 'ביטוח', 'בריאות'], domains: [] }), true)
check('sender: "city" of Carrefour City does not match a private gmail', M.senderMatches({ fromAddress: 'someone5@gmail.com', fromName: 'city' }, { names: ['carrefour', 'city'], domains: [] }), false)
check('sender: an unrelated correspondent', M.senderMatches({ fromAddress: 'dana@other.co.il', fromName: 'Dana' }, { names: ['זגורי'], domains: [] }), false)
check('ranking reads the body preview for invoice words', M.rankContacts([{ fromAddress: 'dana@shop.co.il', subject: 'הזמנה 55', bodyPreview: 'מצורפת חשבונית מס', receivedAt: '2026-10-01' }]).map((x) => x.score), [90])

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
