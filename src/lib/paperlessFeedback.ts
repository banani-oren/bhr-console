// Repair 73 — forward to Paperless: what Paperless can read, and what Paperless answered. PURE (no I/O, integer agorot,
// 'YYYY-MM-DD' strings), shared by the browser and the edge function `invoice-mail-search` (copied by sync:edge). Contents:
//   A  classifyAttachment / documentStatus — a real document = a PDF of any size, or an image ≥ 70 KB that is not inline and
//      not named like a signature (image001, ~WRD0000, Outlook-…, logo, signature); invoiceLink — "פתח באתר הספק";
//      priorForward — the same message / attachment already sent by Oren to the Paperless inbox
//   B  parseNotification — the Hebrew answers of notifications@paperless.tax (ingested · no_document · duplicate);
//      correlate — notification ↔ forward (attachment names first, then time order); forwardsSummary — the tab's line
//   C  duplicateCandidates — the wider search after "זוהה ככפילות" (same supplier, amount ±₪5 or the ex-VAT amount, ±60 days)
import { nameSimilar, normName } from './expenseMatch'

// ── A: attachments ───────────────────────────────────────────────────────────
/** Paperless's own answer says "רק מסמכים מסוג JPG או PDF שגודלם מעל KB70" (seen 12/12/2026) — for images we use its 70 KB
 *  (the prompt said 30 KB); a PDF of any size is still a document (small Anthropic / bunny PDFs were ingested). */
export const MIN_IMAGE_BYTES = 70 * 1024
export type Attachment = { name: string; contentType?: string; size?: number; isInline?: boolean }
export type AttachmentKind = 'document' | 'inline' | 'signature' | 'small_image' | 'other'
const IMAGE_EXT = /\.(png|jpe?g|gif|bmp|heic|tiff?|webp)$/i
const SIGNATURE_NAME = /^(image\d+|~wrd\d+|outlook-|logo|signature|sig[_\-.\d])|(logo|signature|חתימה|banner|facebook|linkedin|instagram|twitter|whatsapp|youtube)/i
export function classifyAttachment(a: Attachment): AttachmentKind {
  const name = (a.name ?? '').trim()
  const ct = (a.contentType ?? '').toLowerCase()
  if (/\.pdf$/i.test(name) || ct === 'application/pdf') return 'document'
  if (IMAGE_EXT.test(name) || ct.startsWith('image/')) {
    if (a.isInline) return 'inline'
    if (SIGNATURE_NAME.test(name)) return 'signature'
    if ((a.size ?? 0) < MIN_IMAGE_BYTES) return 'small_image'
    return 'document'
  }
  return 'other'
}
export const isRealDocument = (a: Attachment) => classifyAttachment(a) === 'document'
/** 'document' when at least one attachment is something Paperless can read; 'no_document' otherwise (also: no attachments) */
export const documentStatus = (atts: Attachment[]): 'document' | 'no_document' => (atts.some(isRealDocument) ? 'document' : 'no_document')
/** names only (when the metadata was never listed): a PDF, or an image that is not named like a signature */
export const nameLooksLikeDocument = (n: string) => /\.pdf$/i.test(n) || (IMAGE_EXT.test(n) && !SIGNATURE_NAME.test(n))

// ── A: "פתח באתר הספק" ────────────────────────────────────────────────────────
const INVOICE_LINK_WORDS = /invoice|receipt|billing|bill\b|statement|חשבונית|חשבון|קבלה|לצפייה|לצפיה|להורדה|download|view/i
const BAD_LINK = /unsubscribe|הסר|privacy|מדיניות|terms|תקנון|facebook|instagram|linkedin|twitter|youtube|whatsapp|mailto:|tel:/i
/** the registrable domain: a.b.co.il → b.co.il, mail.anthropic.com → anthropic.com */
export function baseDomain(host: string): string {
  const p = (host ?? '').toLowerCase().replace(/^www\./, '').split('.').filter(Boolean)
  if (p.length <= 2) return p.join('.')
  const sld = p[p.length - 2]
  return (['co', 'org', 'net', 'gov', 'ac', 'muni'].includes(sld) && p[p.length - 1].length === 2 ? p.slice(-3) : p.slice(-2)).join('.')
}
const decodeEntities = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
/** HTML → plain text (block tags become new lines) */
export function htmlToText(html: string): string {
  return decodeEntities((html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim()
}
/**
 * The best invoice / receipt link in a message body: https, on the supplier's domain (a known domain or the sender's own),
 * and the link or its text says invoice / receipt / חשבונית / קבלה / לצפייה. null when none.
 */
export function invoiceLink(html: string, supplierDomains: string[], senderAddress = ''): string | null {
  const doms = new Set([...supplierDomains.map((d) => baseDomain(d)), baseDomain((senderAddress.split('@')[1] ?? ''))].filter(Boolean))
  const out: { href: string; score: number }[] = []
  for (const m of (html ?? '').matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decodeEntities(m[1].trim())
    const text = htmlToText(m[2])
    if (!/^https:\/\//i.test(href) || BAD_LINK.test(href) || BAD_LINK.test(text)) continue
    let host = ''
    try { host = new URL(href).hostname } catch { continue }
    if (!doms.has(baseDomain(host))) continue
    const s = (INVOICE_LINK_WORDS.test(text) ? 2 : 0) + (INVOICE_LINK_WORDS.test(href) ? 1 : 0)
    if (s > 0) out.push({ href, score: s })
  }
  out.sort((a, b) => b.score - a.score)
  return out[0]?.href.slice(0, 1000) ?? null
}

// ── A: already sent to the Paperless inbox ────────────────────────────────────
/** a subject without FW: / RE: / הועבר: prefixes, lower-case, single spaces */
export function normSubject(s: string): string {
  let x = (s ?? '').trim()
  for (let k = 0; k < 5; k++) {
    const y = x.replace(/^\s*(fw|fwd|re|tr|הועבר|הע|השב|תשובה|ת)\s*:\s*/i, '')
    if (y === x) break
    x = y
  }
  return x.toLowerCase().replace(/\s+/g, ' ').trim()
}
export type SentMessage = { id: string; subject: string; sentAt: string; conversationId?: string | null; attachments?: Attachment[]; toAddresses?: string[] }
export type CandidateMsg = { id: string; subject: string; receivedAt: string; conversationId?: string | null; attachments: Attachment[]; toAddresses?: string[] }
/**
 * When did Oren already send this message (or one with the same document attachment — same name and size) to the Paperless
 * inbox? The candidate itself may be such a message (an "FW:" in Sent Items addressed to the inbox). null = never.
 */
export function priorForward(c: CandidateMsg, sent: SentMessage[], inbox: string): { at: string; subject: string } | null {
  const ib = inbox.toLowerCase()
  if ((c.toAddresses ?? []).includes(ib)) return { at: c.receivedAt, subject: c.subject }
  const subj = normSubject(c.subject)
  const docs = c.attachments.filter(isRealDocument).map((a) => `${a.name.toLowerCase()}|${a.size ?? -1}`)
  const hits = sent.filter((s) => s.id !== c.id && (
    (c.conversationId && s.conversationId === c.conversationId) ||
    (subj.length >= 6 && normSubject(s.subject) === subj) ||
    (docs.length > 0 && (s.attachments ?? []).some((a) => isRealDocument(a) && docs.includes(`${a.name.toLowerCase()}|${a.size ?? -1}`)))
  )).sort((a, b) => a.sentAt.localeCompare(b.sentAt))
  return hits[0] ? { at: hits[0].sentAt, subject: hits[0].subject } : null
}

// ── B: Paperless's answer ─────────────────────────────────────────────────────
export const PAPERLESS_NOTIFY_FROM = 'notifications@paperless.tax'
export type ForwardResult = 'pending' | 'ingested' | 'no_document' | 'duplicate' | 'unknown'
export type NotifyFile = { name: string; reason: 'duplicate' | 'signature' | 'received' | 'other' }
export type ParsedNotification = { kind: Exclude<ForwardResult, 'pending'>; count: number | null; files: NotifyFile[] }
const FILE_RE = /[^\s"'<>:\\/|?*,;()[\]]+\.(pdf|png|jpe?g|gif|bmp|heic|tiff?|webp|docx?|xlsx?|html?|txt|zip|eml|msg)\b/gi
/**
 * The three templates (subject + body text):
 *   "אישור קבלת N מסמכים בדואל"                                  → ingested (count N)
 *   "אף מסמך לא התקבל במערכת" + a file "זוהה ככפילות"              → duplicate (the document is already in Paperless)
 *   "אף מסמך לא התקבל במערכת" + "חתימות או נספחים שלא קשורים"      → no_document (Paperless found nothing to read)
 * Anything else → unknown.
 */
export function parseNotification(subject: string, bodyText: string): ParsedNotification {
  const text = `${subject ?? ''}\n${bodyText ?? ''}`
  const files: NotifyFile[] = []
  // the body lists files under section headings ("נקלטו בהצלחה" · "*לא* נקלטו … חתימות או נספחים" · "זוהו ככפילות")
  let section: NotifyFile['reason'] = 'other'
  for (const line of text.split(/\n/)) {
    const names = [...line.matchAll(FILE_RE)].map((m) => m[0])
    const heading = names.length === 0 || /:\s*$/.test(line.trim())
    if (/כפילות|כפול|duplicate/i.test(line)) section = 'duplicate'
    else if (/חתימ|נספח|signature/i.test(line)) section = 'signature'
    else if (/נקלטו בהצלחה|התקבלו בהצלחה|נקלט בהצלחה|received successfully/i.test(line)) section = 'received'
    else if (heading && names.length === 0 && !/^\s*$/.test(line) && !/מסמכים הבאים/.test(line)) section = 'other'
    for (const n of names) if (!files.some((f) => f.name === n)) files.push({ name: n, reason: section })
  }
  const recv = text.match(/אישור קבלת\s+(\d+)\s+מסמכ/) ?? text.match(/אישור קבלת\s+(מסמך)/)
  if (recv) return { kind: 'ingested', count: recv[1] === 'מסמך' ? 1 : Number(recv[1]), files }
  if (/אף מסמך לא התקבל|ללא מסמכים מתאימים|לא התקבלו מסמכים|no documents? (were |was )?received/i.test(text)) {
    if (files.some((f) => f.reason === 'duplicate') || /זוהו ככפילות|זוהה ככפילות|duplicate/i.test(text)) return { kind: 'duplicate', count: 0, files }
    return { kind: 'no_document', count: 0, files }
  }
  return { kind: 'unknown', count: null, files }
}

export type FwdRow = { id: string; created_at: string; attachment_names: string[]; result: string | null; notification_id: string | null }
export type NotifyMsg = { id: string; receivedAt: string; parsed: ParsedNotification }
/** a notification answers a forward made at most this long before it (Paperless answers within minutes) */
export const CORRELATE_MAX_MS = 6 * 3600 * 1000
const CLOCK_SKEW_MS = 2 * 60 * 1000
/**
 * Notification ↔ forward, one-to-one, among forwards still pending, sent before the notification (± 2 min skew, ≤ 6 h).
 *   pass 1 — a shared attachment file name (the body lists the files) — the reliable link
 *   pass 2 — time order (oldest notification → oldest forward), ONLY when the forward's file names are unknown or the
 *            notification names no file. Paperless answers out of order (seen 12/12/2026), so names always win.
 * Notifications already used (notification_id) are skipped. Returns forward id → notification.
 */
export function correlate(forwards: FwdRow[], notes: NotifyMsg[]): Map<string, NotifyMsg> {
  const used = new Set(forwards.map((f) => f.notification_id).filter(Boolean) as string[])
  const open = forwards.filter((f) => (f.result ?? 'pending') === 'pending' && !f.notification_id).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const out = new Map<string, NotifyMsg>()
  const sorted = [...notes].filter((n) => !used.has(n.id)).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
  const eligible = (n: NotifyMsg) => {
    const t = Date.parse(n.receivedAt)
    return open.filter((f) => !out.has(f.id) && Date.parse(f.created_at) <= t + CLOCK_SKEW_MS && t - Date.parse(f.created_at) <= CORRELATE_MAX_MS)
  }
  const namesOf = (n: NotifyMsg) => new Set(n.parsed.files.map((f) => f.name.toLowerCase()))
  for (const n of sorted) {
    const names = namesOf(n)
    if (!names.size) continue
    const pick = eligible(n).find((f) => f.attachment_names.some((a) => names.has(a.toLowerCase())))
    if (pick) { out.set(pick.id, n); used.add(n.id) }
  }
  for (const n of sorted) {
    if (used.has(n.id)) continue
    const noNames = namesOf(n).size === 0
    const pick = eligible(n).find((f) => noNames || f.attachment_names.length === 0)
    if (pick) { out.set(pick.id, n); used.add(n.id) }
  }
  return out
}

export const RESULT_LABEL: Record<ForwardResult, string> = {
  pending: 'הועבר לפייפרלס — ממתין לקליטה',
  ingested: 'נקלט בפייפרלס',
  no_document: 'פייפרלס לא מצא מסמך במייל — הורד את החשבונית מאתר הספק',
  duplicate: 'כבר קיים בפייפרלס',
  unknown: 'פייפרלס ענה — בדוק את המייל',
}
/** "הועברו היום N · נקלטו X · כפילות Y · ללא מסמך Z" (today = Asia/Jerusalem date of created_at) */
export function forwardsSummary(rows: { created_at: string; graph_status: string; result?: string | null }[], today: string, dateOf: (iso: string) => string) {
  const t = rows.filter((r) => r.graph_status === 'sent' && dateOf(r.created_at) === today)
  const c = (k: string) => t.filter((r) => (r.result ?? 'pending') === k).length
  return { total: t.length, ingested: c('ingested'), duplicate: c('duplicate'), noDocument: c('no_document'), pending: c('pending'), unknown: c('unknown') }
}
export const summaryText = (s: ReturnType<typeof forwardsSummary>) =>
  `הועברו היום ${s.total} · נקלטו ${s.ingested} · כפילות ${s.duplicate} · ללא מסמך ${s.noDocument}${s.pending ? ` · ממתינות ${s.pending}` : ''}`

// ── C: "כבר קיים בפייפרלס" → a wider search ─────────────────────────────────────
export const DUP_AMOUNT_TOL = 500 // agorot (±₪5)
export const DUP_DAYS = 60
type DupMovement = { txn_date: string; amount: number; description: string; merchant_norm: string }
type DupExpense = { id: string; doc_date: string; supplier: string; amount_total: number; vat: number; removed_at?: string | null }
const dayNum = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000
/**
 * Paperless documents of the same supplier (name signal, or a supplier name Oren already confirmed for this merchant) whose total
 * is within ±₪5 of the charge — or whose amount before VAT is within ±₪5 of the charge's ex-VAT amount — and whose date is within
 * ±60 days. Best first (amount, then date). Documents already taken by another charge are excluded by the caller.
 */
export function duplicateCandidates(m: DupMovement, expenses: DupExpense[], opts: { vatBp?: number; aliasSuppliers?: string[]; taken?: Set<string> } = {}) {
  const vatBp = opts.vatBp ?? 1800
  const exVat = Math.round((m.amount * 10000) / (10000 + vatBp))
  const alias = new Set((opts.aliasSuppliers ?? []).map((s) => normName(s) || s.toLowerCase()))
  return expenses
    .filter((e) => !e.removed_at && !opts.taken?.has(e.id))
    .filter((e) => alias.has(normName(e.supplier) || e.supplier.toLowerCase()) || nameSimilar(e.supplier, m.description) || nameSimilar(e.supplier, m.merchant_norm) || supplierEquivalent(e.supplier, `${m.description} ${m.merchant_norm}`))
    .map((e) => ({ e, da: Math.min(Math.abs(e.amount_total - m.amount), Math.abs(e.amount_total - e.vat - exVat)), dd: Math.abs(dayNum(e.doc_date) - dayNum(m.txn_date)) }))
    .filter((x) => x.da <= DUP_AMOUNT_TOL && x.dd <= DUP_DAYS)
    .sort((a, b) => a.da - b.da || a.dd - b.dd)
    .map((x) => ({ id: x.e.id, amountDiff: x.da, days: x.dd }))
}

/** Hebrew ↔ Latin spellings of the same supplier (card statements say "HOT", Paperless says "הוט מובייל בעמ") */
export const SUPPLIER_EQUIV: [RegExp, RegExp][] = [
  [/\bhot\b/i, /הוט/],
  [/cellcom/i, /סלקום/],
  [/partner/i, /פרטנר/],
  [/pelephone/i, /פלאפון/],
  [/bezeq/i, /בזק/],
  [/yes\b/i, /יס\b|די\.?בי\.?אס/],
  [/wolt/i, /וולט/],
  [/ikea/i, /איקאה/],
  [/\bpaz\b/i, /\bפז\b/],
]
export function supplierEquivalent(a: string, b: string): boolean {
  return SUPPLIER_EQUIV.some(([lat, he]) => (lat.test(a) && he.test(b)) || (he.test(a) && lat.test(b)))
}
