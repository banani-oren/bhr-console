// Repair 73 — unit tests of src/lib/paperlessFeedback.ts (synthetic file names; the three Hebrew templates are Paperless's
// real wording of 12/12/2026).   npm run test:paperless-feedback
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const entry = resolve('src/lib/__r73_entry.ts')
writeFileSync(entry, "export * from './paperlessFeedback'\n")
const file = `${(process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')}/r73.bundle.mjs`
try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }
const KB = 1024

// ── A: attachment classifier ──
const C = M.classifyAttachment
check('PDF of any size = document', C({ name: 'Invoice-AAAA-0001.pdf', contentType: 'application/pdf', size: 9 * KB, isInline: false }), 'document')
check('PDF by content type only', C({ name: 'download', contentType: 'application/pdf', size: 200 * KB }), 'document')
check('inline image = inline', C({ name: 'scan.jpg', contentType: 'image/jpeg', size: 400 * KB, isInline: true }), 'inline')
check('~WRD0000.jpg = signature', C({ name: '~WRD0000.jpg', contentType: 'image/jpeg', size: 0, isInline: false }), 'signature')
check('image001.jpg = signature (even when big)', C({ name: 'image001.jpg', contentType: 'image/jpeg', size: 120 * KB, isInline: false }), 'signature')
check('Outlook-abc.png = signature', C({ name: 'Outlook-x1y2.png', contentType: 'image/png', size: 90 * KB }), 'signature')
check('company_logo.png = signature', C({ name: 'company_logo.png', contentType: 'image/png', size: 90 * KB }), 'signature')
check('small attached photo = small_image', C({ name: 'receipt.jpg', contentType: 'image/jpeg', size: 40 * KB, isInline: false }), 'small_image')
check('attached photo ≥ 70 KB = document', C({ name: 'receipt.jpg', contentType: 'image/jpeg', size: 70 * KB, isInline: false }), 'document')
check('docx = other', C({ name: 'terms.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 50 * KB }), 'other')
check('documentStatus: only signatures → no_document', M.documentStatus([{ name: '~WRD0000.jpg', size: 0 }, { name: 'image001.jpg', size: 10 * KB }]), 'no_document')
check('documentStatus: signatures + PDF → document', M.documentStatus([{ name: 'image001.jpg', size: 10 * KB }, { name: '12345.pdf', size: 80 * KB }]), 'document')
check('documentStatus: no attachments → no_document', M.documentStatus([]), 'no_document')
check('names only: image002.png is not a document', M.nameLooksLikeDocument('image002.png'), false)

// ── A: "פתח באתר הספק" ──
const html = `<p>Your payment was successful!</p><a href="https://example-cdn.net/unsubscribe?u=1">Unsubscribe</a>
  <a href="https://dash.example-cdn.net/account/billing/invoice/77">View invoice</a> <a href="https://evil.test/invoice">invoice</a>
  <a href="http://dash.example-cdn.net/invoice/1">old http</a>`
check('invoiceLink: supplier domain + invoice text, https only', M.invoiceLink(html, ['example-cdn.net'], 'no-reply@example-cdn.net'), 'https://dash.example-cdn.net/account/billing/invoice/77')
check('invoiceLink: the sender domain counts as the supplier', M.invoiceLink('<a href="https://my.supplier.co.il/bills?id=9">לצפייה בחשבונית</a>', [], 'invoices@mail.supplier.co.il'), 'https://my.supplier.co.il/bills?id=9')
check('invoiceLink: none', M.invoiceLink('<a href="https://other.test/x">חשבונית</a>', ['example.test'], 'a@example.test'), null)
check('baseDomain co.il', M.baseDomain('a.b.supplier.co.il'), 'supplier.co.il')
check('htmlToText', M.htmlToText('<p>שלום,</p><div>a &amp; b<br>c</div>'), 'שלום,\na & b\nc')

// ── A: already sent to the Paperless inbox ──
const INBOX = 'bk_test@mail.paperless.tax'
const cand = { id: 'm1', subject: 'חשבונית חודשית X', receivedAt: '2026-11-10T08:00:00Z', conversationId: 'conv-1', attachments: [{ name: '555.pdf', size: 90000 }], toAddresses: ['oren@example.test'] }
check('normSubject strips FW:/RE:/הועבר:', M.normSubject('FW: RE: הועבר: Invoice  May'), 'invoice may')
check('prior: the candidate itself was sent to the inbox', M.priorForward({ ...cand, toAddresses: [INBOX] }, [], INBOX), { at: '2026-11-10T08:00:00Z', subject: 'חשבונית חודשית X' })
check('prior: same conversation', M.priorForward(cand, [{ id: 's1', subject: 'something', sentAt: '2026-11-18T16:39:00Z', conversationId: 'conv-1' }], INBOX)?.at, '2026-11-18T16:39:00Z')
check('prior: FW: same subject', M.priorForward(cand, [{ id: 's1', subject: 'FW: חשבונית חודשית X', sentAt: '2026-11-18T16:39:00Z' }], INBOX)?.at, '2026-11-18T16:39:00Z')
check('prior: same attachment name + size', M.priorForward(cand, [{ id: 's1', subject: 'other', sentAt: '2026-11-19T10:00:00Z', attachments: [{ name: '555.PDF', size: 90000 }] }], INBOX)?.at, '2026-11-19T10:00:00Z')
check('prior: same name, other size → no', M.priorForward(cand, [{ id: 's1', subject: 'other', sentAt: '2026-11-19T10:00:00Z', attachments: [{ name: '555.pdf', size: 1 }] }], INBOX), null)
check('prior: earliest of several', M.priorForward(cand, [{ id: 's2', subject: 'FW: חשבונית חודשית X', sentAt: '2026-11-20T10:00:00Z' }, { id: 's1', subject: 'Fwd: חשבונית חודשית X', sentAt: '2026-11-12T10:00:00Z' }], INBOX)?.at, '2026-11-12T10:00:00Z')
check('prior: never', M.priorForward(cand, [{ id: 's1', subject: 'another invoice', sentAt: '2026-11-19T10:00:00Z' }], INBOX), null)

// ── B: the three templates (Paperless's real wording, synthetic file names) ──
const TAIL = 'כתובת הדואל ממנה נשלחה ההודעה היא: oren@example.test\nשימו לב: רק מסמכים מסוג JPG או PDF שגודלם מעל KB70 שאינם מוגנים על ידי סיסמה מתקבלים בשליחת דואר\nלמעבר לרשימת המסמכים הממתינים'
const ING = 'שלום,\nהמסמכים הבאים נקלטו בהצלחה במערכת:\nInvoice-AAAA-0001.pdf\nReceipt-1111-2222.pdf\n' + TAIL
const DUP_SIG = 'שלום,\nהודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים\nהמסמכים הבאים *לא* נקלטו במערכת, כנראה בגלל שהם חתימות או נספחים שלא קשורים:\n~WRD0000.jpg - 0KB\nimage001.jpg - 10KB\nהמסמכים הבאים זוהו ככפילות ולכן לא עלו בשנית:\n99999.pdf\n' + TAIL
const SIG = 'שלום,\nהודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים\nהמסמכים הבאים *לא* נקלטו במערכת, כנראה בגלל שהם חתימות או נספחים שלא קשורים:\n~WRD0000.jpg - 0KB\nimage001.jpg - 10KB\n' + TAIL
const DUP = 'שלום,\nהודעת דואל שהתקבלה במערכת הייתה ללא מסמכים מתאימים\nהמסמכים הבאים זוהו ככפילות ולכן לא עלו בשנית:\nABCD-1234.pdf\n' + TAIL
const P = M.parseNotification
check('ingested: count + files', P('אישור קבלת 2 מסמכים בדואל', ING), { kind: 'ingested', count: 2, files: [{ name: 'Invoice-AAAA-0001.pdf', reason: 'received' }, { name: 'Receipt-1111-2222.pdf', reason: 'received' }] })
check('ingested: one document', P('אישור קבלת 1 מסמכים בדואל', 'שלום,\nהמסמכים הבאים נקלטו בהצלחה במערכת:\nr_1.pdf\n' + TAIL).count, 1)
check('no_document: only signatures', P('אף מסמך לא התקבל במערכת', SIG), { kind: 'no_document', count: 0, files: [{ name: '~WRD0000.jpg', reason: 'signature' }, { name: 'image001.jpg', reason: 'signature' }] })
check('duplicate: signatures + a duplicate PDF → duplicate', P('אף מסמך לא התקבל במערכת', DUP_SIG), { kind: 'duplicate', count: 0, files: [{ name: '~WRD0000.jpg', reason: 'signature' }, { name: 'image001.jpg', reason: 'signature' }, { name: '99999.pdf', reason: 'duplicate' }] })
check('duplicate only', P('אף מסמך לא התקבל במערכת', DUP), { kind: 'duplicate', count: 0, files: [{ name: 'ABCD-1234.pdf', reason: 'duplicate' }] })
check('the tail\'s address is not a file', P('x', TAIL).files, [])
check('anything else → unknown', P('עדכון מערכת', 'שלום, גרסה חדשה').kind, 'unknown')

// ── B: correlation ──
const f = (id, at, names, extra = {}) => ({ id, created_at: at, attachment_names: names, result: 'pending', notification_id: null, ...extra })
const n = (id, at, subj, body) => ({ id, receivedAt: at, parsed: P(subj, body) })
const fw = [f('a', '2026-12-12T20:32:18Z', ['Invoice-AAAA-0001.pdf', 'Receipt-1111-2222.pdf']), f('b', '2026-12-12T20:32:19Z', ['ABCD-1234.pdf']), f('c', '2026-12-12T20:32:20Z', ['99999.pdf', '~WRD0000.jpg', 'image001.jpg'])]
// Paperless answers out of order (seen 12/12/2026): c's answer first, then b's, then a's
const ns = [n('n3', '2026-12-12T20:32:27Z', 'אף מסמך לא התקבל במערכת', DUP_SIG), n('n2', '2026-12-12T20:32:28Z', 'אף מסמך לא התקבל במערכת', DUP), n('n1', '2026-12-12T20:32:29Z', 'אישור קבלת 2 מסמכים בדואל', ING)]
const cor = (fws, nts) => Object.fromEntries([...M.correlate(fws, nts)].map(([k, v]) => [k, v.id]))
check('by file names, whatever the order', cor(fw, ns), { c: 'n3', b: 'n2', a: 'n1' })
check('a notification before the forward is ignored', cor([f('a', '2026-12-12T21:00:00Z', ['Invoice-AAAA-0001.pdf'])], [n('n1', '2026-12-12T20:32:29Z', 'אישור קבלת 2 מסמכים בדואל', ING)]), {})
check('older than 6 h is ignored', cor([f('a', '2026-12-12T08:00:00Z', ['Invoice-AAAA-0001.pdf'])], [n('n1', '2026-12-12T20:32:29Z', 'אישור קבלת 2 מסמכים בדואל', ING)]), {})
check('a used notification is skipped', cor([f('a', '2026-12-12T20:32:18Z', ['Invoice-AAAA-0001.pdf']), f('z', '2026-12-12T20:00:00Z', [], { notification_id: 'n1', result: 'ingested' })], [n('n1', '2026-12-12T20:32:29Z', 'אישור קבלת 2 מסמכים בדואל', ING)]), {})
check('names unknown → time order', cor([f('x', '2026-12-12T20:32:18Z', []), f('y', '2026-12-12T20:32:19Z', [])], [n('n2', '2026-12-12T20:33:00Z', 'אף מסמך לא התקבל במערכת', DUP), n('n1', '2026-12-12T20:32:40Z', 'אישור קבלת 2 מסמכים בדואל', ING)]), { x: 'n1', y: 'n2' })
check("Oren's own forward's answer (other names) never takes ours", cor([f('a', '2026-12-12T20:32:18Z', ['Invoice-AAAA-0001.pdf'])], [n('n9', '2026-12-12T20:32:25Z', 'אף מסמך לא התקבל במערכת', DUP)]), {})
check('a resolved forward is not reassigned', cor([f('a', '2026-12-12T20:32:18Z', ['ABCD-1234.pdf'], { result: 'duplicate' })], [n('n2', '2026-12-12T20:32:28Z', 'אף מסמך לא התקבל במערכת', DUP)]), {})

// ── B: summary line ──
const dateOf = (iso) => iso.slice(0, 10)
const rows = [{ created_at: '2026-12-12T20:00:00Z', graph_status: 'sent', result: 'ingested' }, { created_at: '2026-12-12T20:00:01Z', graph_status: 'sent', result: 'duplicate' }, { created_at: '2026-12-12T20:00:02Z', graph_status: 'sent', result: 'no_document' }, { created_at: '2026-12-12T20:00:03Z', graph_status: 'sent', result: 'pending' }, { created_at: '2026-12-12T20:00:04Z', graph_status: 'failed:500', result: null }, { created_at: '2026-12-11T20:00:00Z', graph_status: 'sent', result: 'ingested' }]
const S = M.forwardsSummary(rows, '2026-12-12', dateOf)
check('summary counts today only, sent only', S, { total: 4, ingested: 1, duplicate: 1, noDocument: 1, pending: 1, unknown: 0 })
check('summary text', M.summaryText(S), 'הועברו היום 4 · נקלטו 1 · כפילות 1 · ללא מסמך 1 · ממתינות 1')

// ── C: the wider search after "כבר קיים בפייפרלס" ──
const mv = { txn_date: '2026-11-26', amount: 16049, description: 'HOT', merchant_norm: 'hot' }
const ex = (id, date, supplier, total, vat, extra = {}) => ({ id, doc_date: date, supplier, amount_total: total, vat, removed_at: null, ...extra })
check('supplierEquivalent HOT ↔ הוט', M.supplierEquivalent('HOT', 'הוט מובייל בעמ'), true)
check('supplierEquivalent no false friend', M.supplierEquivalent('HOTEL ROMA', 'הוט מובייל'), false)
const D = (exps, o) => M.duplicateCandidates(mv, exps, o).map((x) => x.id)
check('same supplier (Hebrew name), amount ±₪5, ±60 days', D([ex('e1', '2026-11-13', 'הוט מובייל בעמ', 16300, 2486), ex('e2', '2026-11-20', 'סלקום', 16049, 2448)]), ['e1'])
check('ex-VAT amount matches', D([ex('e1', '2026-12-01', 'הוט מובייל בעמ', 20000, 6399)]), ['e1'])
check('> ₪5 apart → none', D([ex('e1', '2026-11-13', 'הוט מובייל בעמ', 16700, 2547)]), [])
check('> 60 days → none', D([ex('e1', '2026-09-20', 'הוט מובייל בעמ', 16049, 2448)]), [])
check('taken / removed excluded', D([ex('e1', '2026-11-13', 'הוט מובייל בעמ', 16049, 2448), ex('e2', '2026-11-14', 'הוט מובייל בעמ', 16049, 2448, { removed_at: '2026-12-01' })], { taken: new Set(['e1']) }), [])
check('closest amount first, then date', D([ex('e2', '2026-11-25', 'הוט מובייל בעמ', 16200, 2471), ex('e1', '2026-10-30', 'הוט מובייל בעמ', 16049, 2448)]), ['e1', 'e2'])
check('a confirmed supplier name (alias) counts', D([ex('e1', '2026-11-26', 'ספק בשם אחר', 16049, 2448)], { aliasSuppliers: ['ספק בשם אחר'] }), ['e1'])

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
