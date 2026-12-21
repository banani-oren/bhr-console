// Repair 85 — unit tests of src/lib/mailAutomation.ts: when the console searches by itself, the approved auto-forward rule (only
// an exact match under a rule Oren switched on), the parser for rejections of e-mails NOT sent by the console (suppliers who send
// to the Paperless inbox directly, Oren's manual forwards), and the fix-option chooser. Synthetic data; Paperless's real wording.
//   npm run test:mail-automation
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const entry = resolve('src/lib/__r85m_entry.ts')
writeFileSync(entry, "export * from './mailAutomation'\nexport { parseNotification } from './paperlessFeedback'\n")
const file = `${(process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')}/r85m.bundle.mjs`
try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }
const KB = 1024

// ── B: when ──
const due = (o) => M.autoSearchDue({ trigger: 'cron', ...o })
const SUN = new Date('2026-12-20T08:00:00Z'), FRI = new Date('2026-12-25T08:00:00Z'), SAT = new Date('2026-12-26T08:00:00Z')
check('cron: never ran → due', due({ now: SUN, lastAutoAt: null }), true)
check('cron: Friday → never', due({ now: FRI, lastAutoAt: null }), false)
check('cron: Saturday → never', due({ now: SAT, lastAutoAt: null }), false)
check('cron: 3 h ago, no new sync → not due', due({ now: SUN, lastAutoAt: '2026-12-20T05:00:00Z' }), false)
check('cron: a bank / Paperless sync after the last run → due (every sync)', due({ now: SUN, lastAutoAt: '2026-12-20T05:00:00Z', lastSyncAt: '2026-12-20T06:00:00Z' }), true)
check('cron: sync before the last run → not due', due({ now: SUN, lastAutoAt: '2026-12-20T05:00:00Z', lastSyncAt: '2026-12-20T04:00:00Z' }), false)
check('cron: 20 h → due (at least daily)', due({ now: SUN, lastAutoAt: '2026-12-19T12:00:00Z' }), true)
check('cron: partial → continue on the next tick', due({ now: SUN, lastAutoAt: '2026-12-20T07:50:00Z', partial: true }), true)
check('open tab: 7 h → due (any day)', M.autoSearchDue({ trigger: 'open_tab', now: SAT, lastAutoAt: '2026-12-26T01:00:00Z' }), true)
check('open tab: 5 h → not due', M.autoSearchDue({ trigger: 'open_tab', now: SAT, lastAutoAt: '2026-12-26T03:00:00Z' }), false)
check('open tab: never → due', M.autoSearchDue({ trigger: 'open_tab', now: SAT, lastAutoAt: null }), true)
const S = M.autoSearchable
check('window still open (txn +60 ≥ today)', S({ txn_date: '2026-11-01' }, '2026-12-20T05:00:00Z', '2026-12-21'), true)
check('window closed, searched after it closed → no', S({ txn_date: '2026-09-01' }, '2026-12-01T05:00:00Z', '2026-12-21'), false)
check('window closed, last searched before it closed → once more', S({ txn_date: '2026-09-01' }, '2026-10-01T05:00:00Z', '2026-12-21'), true)
check('never searched, 10 months old → yes', S({ txn_date: '2026-02-01' }, null, '2026-12-21'), true)
check('never searched, > 12 months → no', S({ txn_date: '2025-11-01' }, null, '2026-12-21'), false)
check('senderMerchants by base domain', M.senderMerchants('Billing <x>'.length ? 'invoices@mail.acme-example.com' : '', [{ merchant_norm: 'acme', domains: ['acme-example.com'] }, { merchant_norm: 'other', domains: ['other.co.il'] }]), ['acme'])
check('senderMerchants: unknown domain → none', M.senderMerchants('a@unknown.org', [{ merchant_norm: 'acme', domains: ['acme-example.com'] }]), [])

// ── B: auto-forward only under the rule and only for an exact match ──
check('exact amount ±₪1 (with agorot)', M.exactAmountIn({ amount: 33547 }, 'Total ₪335.47'), true)
check('exact amount: 1 shekel off ok', M.exactAmountIn({ amount: 33547 }, 'סה"כ 336.40'), true)
check('exact amount: whole number only is not exact', M.exactAmountIn({ amount: 33500 }, 'paid 335'), false)
check('exact amount: from the mailbox index (PDF text)', M.exactAmountIn({ amount: 16049 }, 'פירוט החשבון', [16049]), true)
check('exact amount: ex-VAT only is not exact', M.exactAmountIn({ amount: 11800 }, 'סכום 100.00'), false)
const PDF = [{ name: 'Invoice-1.pdf', contentType: 'application/pdf', size: 40 * KB, isInline: false }]
const cand = (o = {}) => ({ status: 'found', message_id: 'm1', doc_kind: 'document', prior_forward_at: null, match_reasons: ['domain', 'amount', 'exact_amount', 'document'], attachments: PDF, ...o })
const AF = M.autoForwardCheck
check('rule off (default) → never', AF(cand(), { ruleOn: false, alreadyForwarded: false }), { ok: false, why: 'no_rule' })
check('rule on + exact → forward', AF(cand(), { ruleOn: true, alreadyForwarded: false }), { ok: true })
check('rule on, amount not exact → no', AF(cand({ match_reasons: ['domain', 'amount'] }), { ruleOn: true, alreadyForwarded: false }), { ok: false, why: 'not_exact_amount' })
check('rule on, supplier not matched (amount only) → no', AF(cand({ match_reasons: ['amount', 'exact_amount'] }), { ruleOn: true, alreadyForwarded: false }), { ok: false, why: 'not_supplier' })
check('rule on, image only (no PDF) → no', AF(cand({ attachments: [{ name: 'scan.jpg', contentType: 'image/jpeg', size: 300 * KB }] }), { ruleOn: true, alreadyForwarded: false }), { ok: false, why: 'no_pdf' })
check('rule on, no_document → no', AF(cand({ doc_kind: 'no_document' }), { ruleOn: true, alreadyForwarded: false }), { ok: false, why: 'no_pdf' })
check('rule on, Oren already sent it → no', AF(cand({ prior_forward_at: '2026-12-01T00:00:00Z' }), { ruleOn: true, alreadyForwarded: false }), { ok: false, why: 'prior_forward' })
check('rule on, already forwarded by the console → no', AF(cand(), { ruleOn: true, alreadyForwarded: true }), { ok: false, why: 'forwarded' })
check('rule on, not found → no', AF(cand({ status: 'not_found', message_id: null }), { ruleOn: true, alreadyForwarded: false }), { ok: false, why: 'not_found' })
check('label', M.autoForwardLabel('Anthropic'), 'העבר אוטומטית חשבוניות מ-Anthropic')

// ── C: rejections of e-mails the console never sent (Paperless's real wording, synthetic names) ──
const TAIL = (who) => `כתובת הדואל ממנה נשלחה ההודעה היא: ${who}\nשימו לב: רק מסמכים מסוג JPG או PDF שגודלם מעל KB70 שאינם מוגנים על ידי סיסמה מתקבלים בשליחת דואר\nלמעבר לרשימת המסמכים הממתינים`
const SIG = (who) => 'שלום,\nהודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים\nהמסמכים הבאים *לא* נקלטו במערכת, כנראה בגלל שהם חתימות או נספחים שלא קשורים:\nlogo.png - 12KB\nimage001.jpg - 10KB\n' + TAIL(who)
const DUP = (who) => 'שלום,\nהודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים\nהמסמכים הבאים זוהו ככפילות ולכן לא עלו בשנית:\nINV-77.pdf\n' + TAIL(who)
const ING = (who) => 'שלום,\nהמסמכים הבאים נקלטו בהצלחה במערכת:\nINV-88.pdf\n' + TAIL(who)
check('supplier sent directly → no_document → inbox result', M.inboxResultOf(M.parseNotification('אף מסמך לא התקבל במערכת', SIG('billing@supplier-example.co.il')).kind), 'no_document')
check('supplier sent directly → the sender is read from the notification', M.notificationSender(SIG('billing@supplier-example.co.il')), 'billing@supplier-example.co.il')
check("Oren's manual forward → sender = Oren", M.notificationSender(DUP('oren@banani-hr.com')), 'oren@banani-hr.com')
check('duplicate → inbox result', M.inboxResultOf(M.parseNotification('אף מסמך לא התקבל במערכת', DUP('a@b.co.il')).kind), 'duplicate')
check('ingested → inbox result', M.inboxResultOf(M.parseNotification('אישור קבלת 1 מסמכים בדואל', ING('a@b.co.il')).kind), 'ingested')
check('unknown → other', M.inboxResultOf(M.parseNotification('משהו אחר', 'טקסט').kind), 'other')
check('sender: Paperless own addresses ignored', M.notificationSender('מאת: notifications@paperless.tax\nאל x@mail.paperless.tax'), null)
check('sender: one other address in the text', M.notificationSender('הודעה מ supplier@acme-example.com בנושא'), 'supplier@acme-example.com')
check('sender: two addresses, no label → unknown', M.notificationSender('a@x.com ו-b@y.com'), null)
check('originalKql by sender', M.originalKql({ sender: 'billing@supplier-example.co.il', files: [], notifiedAt: '2026-12-20T10:00:00Z' }), 'from:billing@supplier-example.co.il AND received>=2026-12-17 AND received<=2026-12-21')
check('originalKql by file name', M.originalKql({ sender: null, files: ['INV-77.pdf'], notifiedAt: '2026-12-20T10:00:00Z' }), 'INV-77 AND hasattachment:true AND received>=2026-12-17 AND received<=2026-12-21')
check('originalKql: nothing to search by', M.originalKql({ sender: null, files: [], notifiedAt: '2026-12-20T10:00:00Z' }), null)
const om = (id, from, at, att = []) => ({ id, subject: 's', fromAddress: from, receivedAt: at, attachmentNames: att })
const notifiedAt = '2026-12-20T10:00:00Z'
check('pickOriginal: file name wins over time', M.pickOriginal([om('near', 'x@s.co.il', '2026-12-20T09:59:00Z'), om('file', 'x@s.co.il', '2026-12-20T07:00:00Z', ['INV-77.pdf'])], { files: ['INV-77.pdf'], sender: 'x@s.co.il', notifiedAt })?.id, 'file')
check('pickOriginal: never the notification itself', M.pickOriginal([om('n', 'notifications@paperless.tax', '2026-12-20T10:00:00Z')], { files: [], sender: null, notifiedAt }), null)
check('pickOriginal: after the notification → no', M.pickOriginal([om('late', 'x@s.co.il', '2026-12-20T11:00:00Z')], { files: [], sender: 'x@s.co.il', notifiedAt }), null)
check('pickOriginal: nearest by time', M.pickOriginal([om('a', 'x@s.co.il', '2026-12-19T10:00:00Z'), om('b', 'x@s.co.il', '2026-12-20T09:00:00Z')], { files: [], sender: 'x@s.co.il', notifiedAt })?.id, 'b')

// ── C: the fix-option chooser ──
const F = M.chooseFix
check('a real PDF Paperless skipped → forward only the file', F({ found: true, attachments: [{ name: 'image001.jpg', contentType: 'image/jpeg', size: 9 * KB }, { name: 'INV-9.pdf', contentType: 'application/pdf', size: 60 * KB }], html: '', domains: [], sender: 'x@s.co.il' }), { kind: 'forward_file', attachment: 'INV-9.pdf', size: 60 * KB })
check('a big scanned image → forward only the file', F({ found: true, attachments: [{ name: 'scan.jpg', contentType: 'image/jpeg', size: 300 * KB }], html: '', domains: [], sender: 'x@s.co.il' }).kind, 'forward_file')
check('PDF preferred over an image', F({ found: true, attachments: [{ name: 'scan.jpg', contentType: 'image/jpeg', size: 900 * KB }, { name: 'a.pdf', contentType: 'application/pdf', size: 10 * KB }], html: '', domains: [], sender: 'x@s.co.il' }).attachment, 'a.pdf')
check('the invoice is a link in the body → open the link', F({ found: true, attachments: [{ name: 'logo.png', contentType: 'image/png', size: 5 * KB }], html: '<a href="https://portal.supplier-example.co.il/invoice/123">לצפייה בחשבונית</a>', domains: [], sender: 'billing@supplier-example.co.il' }), { kind: 'open_link', url: 'https://portal.supplier-example.co.il/invoice/123' })
check('a link on another domain is not trusted → ask for a PDF', F({ found: true, attachments: [], html: '<a href="https://evil.example/invoice">חשבונית</a>', domains: [], sender: 'billing@supplier-example.co.il' }).kind, 'ask_pdf')
check('inline images only → ask for a PDF', F({ found: true, attachments: [{ name: 'image002.png', contentType: 'image/png', size: 20 * KB, isInline: true }], html: '<p>חשבונית</p>', domains: [], sender: 'x@s.co.il' }), { kind: 'ask_pdf', why: 'images_only' })
check('nothing at all → ask for a PDF', F({ found: true, attachments: [], html: '', domains: [], sender: 'x@s.co.il' }), { kind: 'ask_pdf', why: 'nothing' })
check('original not in the mailbox → not_found', F({ found: false, attachments: [], html: '', domains: [], sender: '' }), { kind: 'not_found' })
check('labels', [M.FIX_LABEL.forward_file, M.FIX_LABEL.open_link, M.FIX_LABEL.ask_pdf], ['העבר רק את הקובץ', 'פתח את הקישור להורדה', 'בקש PDF מהספק'])
const ev = (id, result, at, fix = null) => ({ id, result, received_at: at, fix_status: fix })
check('rejectedOpen: not ingested, not handled, last 30 days, newest first', M.rejectedOpen([ev('a', 'ingested', '2026-12-20T00:00:00Z'), ev('b', 'no_document', '2026-12-19T00:00:00Z'), ev('c', 'duplicate', '2026-12-20T00:00:00Z'), ev('d', 'no_document', '2026-12-18T00:00:00Z', 'done'), ev('e', 'other', '2026-10-01T00:00:00Z')], '2026-12-21T00:00:00Z').map((x) => x.id), ['c', 'b'])

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
