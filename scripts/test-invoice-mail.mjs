// Repair 70 — unit tests of src/lib/invoiceMail.ts (synthetic data only).   npm run test:invoice-mail
import { M } from './r70/bundle.mjs'
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }
const J = (d) => M.stampJerusalem(d)

// ── time window ──
check('window = txn −30 … +60 (Repair 85)', M.searchWindow('2026-11-10'), { from: '2026-10-11', to: '2027-01-09' })
check('inWindow: −30 yes', M.inWindow('2026-11-10', '2026-10-11T08:00:00Z'), true)
check('inWindow: −31 no', M.inWindow('2026-11-10', '2026-10-10T08:00:00Z'), false)
check('inWindow: +60 yes', M.inWindow('2026-11-10', '2027-01-09T08:00:00Z'), true)
check('inWindow: +61 no', M.inWindow('2026-11-10', '2027-01-10T08:00:00Z'), false)

// ── working hours (Asia/Jerusalem) ──
const jt = (iso, h, m) => M.jerusalemTime(iso, h, m)
check('jerusalemTime winter = UTC+2', jt('2026-12-11', 14, 0).toISOString(), '2026-12-11T12:00:00.000Z')
check('jerusalemTime summer = UTC+3', jt('2026-07-10', 14, 0).toISOString(), '2026-07-10T11:00:00.000Z')
check('Fri 14:00 → Sun 09:00', J(M.nextWorkingSlot(jt('2026-12-11', 14, 0))), '13/12/2026 09:00')
check('Thu 18:00 → Sun 09:00', J(M.nextWorkingSlot(jt('2026-12-10', 18, 0))), '13/12/2026 09:00')
check('Sat 10:00 → Sun 09:00', J(M.nextWorkingSlot(jt('2026-12-12', 10, 0))), '13/12/2026 09:00')
check('Mon 08:59 → Mon 09:00', J(M.nextWorkingSlot(jt('2026-12-14', 8, 59))), '14/12/2026 09:00')
check('Mon 12:00 → now', J(M.nextWorkingSlot(jt('2026-12-14', 12, 0))), '14/12/2026 12:00')
check('Mon 17:00 → Tue 09:00 (17:00 is closed)', J(M.nextWorkingSlot(jt('2026-12-14', 17, 0))), '15/12/2026 09:00')
check('Thu 16:59 is working time', M.isWorkingTime(jt('2026-12-10', 16, 59)), true)
check('Sun 09:00 is working time', M.isWorkingTime(jt('2026-12-13', 9, 0)), true)
check('summer Fri → Sun 09:00 (DST)', J(M.nextWorkingSlot(jt('2026-07-10', 14, 0))), '12/07/2026 09:00')
// ── monthly run ──
check('5th on Saturday (12/2026) → Sunday 06/12 09:30', J(M.monthlyRunAt('2026-12')), '06/12/2026 09:30')
check('5th on Friday (02/2027) → Sunday 07/02 09:30', J(M.monthlyRunAt('2027-02')), '07/02/2027 09:30')
check('5th on Tuesday (01/2027) → 05/01 09:30', J(M.monthlyRunAt('2027-01')), '05/01/2027 09:30')
check('due: before 09:30 → no', M.monthlyRunDue(jt('2027-01-05', 9, 0), '2026-12'), null)
check('due: 09:30 → covers 12/2026', M.monthlyRunDue(jt('2027-01-05', 9, 30), '2026-12'), { runMonth: '2027-01', covers: '2026-12' })
check('due: already ran this month → no', M.monthlyRunDue(jt('2027-01-05', 10, 0), '2027-01'), null)
check('due: later in the month (missed tick) → yes', M.monthlyRunDue(jt('2027-01-12', 11, 0), '2026-12')?.covers, '2026-12')
check('due: Saturday 06/12 2026 → no (not working time)', M.monthlyRunDue(jt('2026-12-05', 11, 0), '2026-11'), null)

// ── amounts ──
check('extractAmounts', M.extractAmounts('Total ₪1,234.50 paid, ref 99.9 and 335'), [123450, 9990, 33500])
check('dates, times and numbers glued to letters are not amounts', M.extractAmounts('לתקופה 13/10/2026 עד 12/11/2026 בשעה 09:30 image007.png INV2045'), [])
check('a small whole number never matches a small amount (10 vs ₪10.69)', M.amountInText({ amount: 1069 }, 'Home assignment 10 pages'), false)
check('whole number = the amount in shekels (≥ ₪20) matches', M.amountInText({ amount: 33500 }, 'סה"כ לתשלום 335 ש"ח'), true)
const item = { id: 'a', txn_date: '2026-11-10', description: 'ANTHROPIC CLAUDE SUB', merchant_norm: 'anthropic claude sub anthropic.com us', amount: 33547, source: 'max', account_ref: '9001', category: 'מנויים ותוכנה', original_amount: 9000, original_currency: 'USD' }
check('amount incl. VAT ±₪1', M.amountInText({ amount: 11800 }, 'סה"כ 118.50'), true)
check('ex-VAT amount', M.amountInText({ amount: 11800 }, 'לפני מע"מ 100.00'), true)
check('₪2 off → no', M.amountInText({ amount: 11800 }, 'סה"כ 120.00'), false)
check('FX amount ±1%', M.amountInText(item, 'Amount paid $90.00'), true)

// ── terms + KQL ──
const t = M.termsFor(item)
check('terms: names + known domains', t, { names: ['anthropic', 'claude'], domains: ['anthropic.com', 'mail.anthropic.com', 'stripe.com'] })
check('generic merchant has no names', M.termsFor({ description: 'העברה באינטרנט', merchant_norm: 'העברה באינטרנט' }), { names: [], domains: [] })
check('KQL with supplier', M.buildKql({ names: ['ksp'], domains: ['ksp.co.il'] }, '2026-10-01', '2026-11-30'), '(ksp OR from:ksp.co.il) AND hasattachment:true AND received>=2026-10-01 AND received<=2026-11-30')
check('KQL generic → amount + keywords', M.buildKql({ names: [], domains: [] }, '2026-10-01', '2026-11-30', [640400]), '(6404.00 OR 6,404.00 OR 6404 OR 6,404) AND (חשבונית OR קבלה OR invoice OR receipt OR payment OR תשלום) AND hasattachment:true AND received>=2026-10-01 AND received<=2026-11-30')
check('KQL generic without amounts → null', M.buildKql({ names: [], domains: [] }, '2026-10-01', '2026-11-30'), null)

// ── scoring ──
const msg = (o) => ({ id: o.id ?? 'm1', subject: o.subject ?? 'Your receipt from Anthropic', fromAddress: o.from ?? 'invoice+statements@mail.anthropic.com', fromName: o.fromName ?? 'Anthropic', receivedAt: o.at ?? '2026-11-10T09:00:00Z', bodyPreview: o.body ?? 'Amount paid $90.00', attachmentNames: o.att ?? ['Invoice-123.pdf', 'Receipt-456.pdf'], hasAttachments: o.has ?? true })
const s1 = M.scoreMessage(item, t, msg({}))
check('full match = 100 (supplier 40 + amount 35 + keyword 10 + pdf 5 + ≤3 days 10)', s1.score, 100)
check('domain, no amount, 5 days → 45+10+5+6 = 66 (found)', M.scoreMessage(item, t, msg({ body: 'Thanks', at: '2026-11-15T09:00:00Z' })).score, 66)
check('domain, no amount, 20 days → 45+10+5+3 = 63 (found)', M.scoreMessage(item, t, msg({ body: 'Thanks', at: '2026-11-30T09:00:00Z' })).score, 63)
check('name only (other domain), no amount, 20 days → 40+10+5+3 = 58 (not found)', M.scoreMessage(item, t, msg({ from: 'billing@x-pay.com', fromName: 'Claude billing', body: 'Thanks', at: '2026-11-30T09:00:00Z' })).score, 58)
check('a name inside another word is not a match ("תקו" in "לתקופה")', M.hasWord('חשבונית סלקום לתקופה 13/11', 'תקו'), false)
check('a name as a word is a match', M.hasWord('FW: חשבונית חודשית HOT mobile', 'hot'), true)
check('Exchange X.500 sender (FW by Oren) never gives a supplier signal by itself', M.scoreMessage({ ...item, description: 'AEGEAN UNITY GROUP', merchant_norm: 'aegean unity group' }, M.termsFor({ description: 'AEGEAN UNITY GROUP', merchant_norm: 'aegean unity group' }), msg({ from: '/O=EXCHANGELABS/OU=EXCHANGE ADMINISTRATIVE GROUP/CN=RECIPIENTS/CN=X-OREN', fromName: 'Oren', subject: 'FW: Home Assignment', body: '10 items', att: ['Assignment.pdf'] })).reasons.includes('supplier'), false)
check('signature images are not documents', M.scoreMessage(item, t, msg({ att: ['image001.png', '~WRD0000.jpg'] })).score, 0)
check('other sender, amount only → 35+10+5+10 = 60', M.scoreMessage(item, t, msg({ from: 'x@other.com', fromName: 'Other', subject: 'קבלה', body: '$90.00' })).score, 60)
check('no attachment → 0', M.scoreMessage(item, t, msg({ has: false })).score, 0)
check('attachments not documents (.ics) → 0', M.scoreMessage(item, t, msg({ att: ['invite.ics'] })).score, 0)
check('outside window → 0', M.scoreMessage(item, t, msg({ at: '2027-01-30T09:00:00Z' })).score, 0)
check('FOUND_SCORE = 60', M.FOUND_SCORE, 60)
// pickBest one-to-one
const i2 = { ...item, id: 'b', txn_date: '2026-10-10' }
const picks = M.pickBest([item, i2], t, [msg({ id: 'nov', at: '2026-11-10T09:00:00Z' }), msg({ id: 'oct', at: '2026-10-10T09:00:00Z' })])
check('two charges, two receipts → each its own (nearest date)', picks.map((p) => [p.itemId, p.msg?.id]), [['a', 'nov'], ['b', 'oct']])
const picks2 = M.pickBest([item, { ...item, id: 'c' }], t, [msg({ id: 'only' })])
check('one receipt never used twice', picks2.map((p) => p.msg?.id ?? null).sort(), [null, 'only'].sort())
check('a charge with no candidate → msg null, score 0', M.pickBest([item], t, [])[0], { itemId: 'a', msg: null, score: 0, reasons: [] })

// ── suggested action ──
check('known sender → בקש מהספק', M.suggestedAction({ description: 'HOT', merchant_norm: 'hot', category: 'משרד, תקשורת ואחזקה' }), 'request')
check('restaurant → סמן פרטי', M.suggestedAction({ description: 'שניצל הזהב', merchant_norm: 'שניצל הזהב', category: 'מסעדות וכיבוד' }), 'private')
check('insurance → לא דורש חשבונית', M.suggestedAction({ description: 'מגדל - ביטוח חיים', merchant_norm: 'מגדל - ביטוח חיים', category: 'ביטוחים (לבדיקת כפילויות)' }), 'no_invoice')
check('unknown → בקש מהספק', M.suggestedAction({ description: 'ספק כלשהו', merchant_norm: 'ספק כלשהו', category: 'ציוד ורכישות' }), 'request')

// ── texts ──
check('missing subject', M.missingSubject('2026-11', 12, 671346), 'חשבוניות חסרות — 11/2026 (12 · מע"מ בסיכון ₪6,713)')
check('idit subject', M.iditSubject('2026-11'), 'BANANI HR | התאמת הוצאות 11/2026')
const html = M.missingListHtml({ month: '2026-11', vatAtRisk: 1800, foundWaiting: 3, lines: [{ ...item, request: 'שלום' }, { ...i2, amount: 50000, description: '<b>x</b>' }] })
check('missing list: sorted by amount (largest first)', html.indexOf('&lt;b&gt;x&lt;/b&gt;') < html.indexOf('ANTHROPIC'), true)
check('missing list: escapes HTML', html.includes('<b>x</b>'), false)
check('missing list: deep link to the row', html.includes('https://app.banani-hr.com/cashflow?tab=recon&amp;rm=2026-11&amp;row=a'), true)
check('missing list: found-waiting line', html.includes('3 חשבוניות נמצאו במייל — מחכות לאישור שלך להעברה לפייפרלס'), true)
check('missing list: RTL', html.startsWith('<div dir="rtl"'), true)
const d = M.iditDraftHtml({ month: '2026-11', business: 100000, documented: 50000, pct: 50, vatBefore: 7627, vatAfter: 5000, forwardedToday: [{ date: '2026-11-03', name: 'KSP', amount: 438100 }], privates: [], noPayment: [], stillMissing: 4, missingKartesset: ['2026-11'] })
check('idit: forwarded table + count', d.includes('הועברו היום לפייפרלס: 1 חשבוניות') && d.includes('KSP'), true)
check('idit: still missing count only', d.includes('עדיין חסרות 4 חשבוניות — אני מטפל.'), true)
check('idit: kartesset line', d.includes('אשמח לכרטסת ההוצאות של 11/2026.'), true)
check('idit: no empty sections', d.includes('הוצאות פרטיות'), false)
check('idit: no emoji', /[\u{1F300}-\u{1FAFF}☀-➿]/u.test(d), false)
check('kartesset 11/2026 by subject', M.isKartessetFor({ subject: 'כרטסת הוצאות 11/2026', attachmentNames: [] }, '2026-11'), true)
check('kartesset by month name', M.isKartessetFor({ subject: 'כרטסת נובמבר 2026', attachmentNames: [] }, '2026-11'), true)
check('kartesset of another month → no', M.isKartessetFor({ subject: 'כרטסת הוצאות 10/2026', attachmentNames: [] }, '2026-11'), false)
check('not a kartesset → no', M.isKartessetFor({ subject: 'חשבונית 11/2026', attachmentNames: [] }, '2026-11'), false)
check('paperless inbox regex', [M.PAPERLESS_INBOX_RE.test(M.DEFAULT_PAPERLESS_INBOX), M.PAPERLESS_INBOX_RE.test('x@evil.com'), M.PAPERLESS_INBOX_RE.test('a@mail.paperless.tax.evil.com')], [true, false, false])

// ── Repair 73 follow-up: HOT internet (MAX "HOT" ₪160.49) — the bill's amount lives only in its PDF ──
{
  const hot = { id: 'h', txn_date: '2026-11-26', description: 'HOT', merchant_norm: 'hot', amount: 16049, source: 'max', account_ref: '0000', category: null }
  const ht = M.termsFor(hot)
  check('HOT terms: hot + hot-info.net.il', [ht.names, ht.domains.includes('hot-info.net.il')], [['hot'], true])
  check('amount search KQL (decimals only, supplier kept)', M.buildAmountKql(ht, '2026-10-27', '2027-01-10', 16049), '(hot OR from:hot.net.il OR from:hotmobile.co.il OR from:hot-info.net.il) AND (160.49) AND hasattachment:true AND received>=2026-10-27 AND received<=2027-01-10')
  check('no amount search without supplier terms / under ₪20', [M.buildAmountKql({ names: [], domains: [] }, 'a', 'b', 16049), M.buildAmountKql(ht, 'a', 'b', 1990)], [null, null])
  check('amount searches: distinct, ≥ ₪20, at most 3', M.amountSearchAmounts([{ amount: 16049 }, { amount: 16049 }, { amount: 1500 }, { amount: 2000 }, { amount: 3000 }, { amount: 4000 }]), [16049, 2000, 3000])
  const internet = { id: 'int', subject: 'פירוט החשבון החודשי שלך', fromAddress: 'service@hot-info.net.il', fromName: 'HOT', receivedAt: '2026-12-03T23:58:00Z', bodyPreview: 'This message (including any attachments) is intended only', attachmentNames: ['10022026.jpg', 'hB69114307_2.3new.jpg', '63538990_202611.pdf'], hasAttachments: true }
  const mobileFw = { id: 'mob', subject: 'FW: חשבונית חודשית HOT mobile לתקופת 13/10/2026 עד 12/11/2026', fromAddress: '/O=EXCHANGELABS/OU=EXCHANGE ADMINISTRATIVE GROUP/CN=RECIPIENTS/CN=X-OREN', fromName: 'Oren Banani', receivedAt: '2026-11-18T16:39:00Z', bodyPreview: 'From: HOT mobile', attachmentNames: ['64109601.pdf', '~WRD0000.jpg', 'image001.jpg'], hasAttachments: true }
  check('internet bill: HOT domain now', M.scoreMessage(hot, ht, internet).reasons.includes('domain'), true)
  check('without the index amount the mobile forward still wins (the old miss)', M.pickBest([hot], ht, [mobileFw, { ...internet, fromAddress: 'service@x.test' }])[0].msg?.id, 'mob')
  const withIdx = { ...internet, indexAmounts: [16049] }
  check('index amount → "amount" (+35)', M.scoreMessage(hot, ht, withIdx).score - M.scoreMessage(hot, ht, internet).score, 35)
  check('index amount of ANOTHER charge gives nothing', M.scoreMessage({ ...hot, amount: 20887 }, ht, withIdx).reasons.includes('amount'), false)
  check('the HOT internet bill wins over the HOT mobile forward', M.pickBest([hot], ht, [mobileFw, withIdx])[0].msg?.id, 'int')
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
