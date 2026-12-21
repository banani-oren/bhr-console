// Repair 85 (Oren 21/12/2026) — the mailbox works on its own, and every Paperless rejection is caught. PURE (no I/O, integer agorot,
// ISO strings); shared by the browser, the unit tests (npm run test:mail-automation) and invoice-mail-search (sync:edge).
//   B  autoSearchDue / autoSearchable — when the console searches by itself (every sync, at least daily Sun–Thu, on opening the tab
//      after 6 h) and which open charges it searches (window −30/+60 still open, or never searched in the last 12 months)
//      senderMerchants — a new message from a known supplier domain → the merchants it may belong to
//      exactAmountIn / autoForwardCheck — the per-supplier rule Oren switches on: forwarded without a click ONLY when
//      supplier + amount ±₪1 + a real PDF attachment (never otherwise; default off for every supplier)
//   C  inboxResultOf / notificationSender / originalKql / pickOriginal / chooseFix — every answer of notifications@paperless.tax,
//      whoever sent the original, and the one-click fix for a rejected e-mail (forward only the file · open the link · ask for a PDF)
import { addDaysIso, daysBetween, extractNumbers, jerusalemParts, WINDOW_AFTER_DAYS, type MailItem } from './invoiceMail'
import { baseDomain, classifyAttachment, invoiceLink, type Attachment, type ForwardResult } from './paperlessFeedback'

// ── B: when ─────────────────────────────────────────────────────────────────────
export const AUTO_SEARCH_EVERY_MS = 20 * 3600 * 1000
export const OPEN_TAB_STALE_MS = 6 * 3600 * 1000
/** a group searched by the automatic run in the last 20 hours is not searched again by the next tick (the run resumes) */
export const AUTO_RESEARCH_MS = 20 * 3600 * 1000
export const NEVER_SEARCHED_LOOKBACK_DAYS = 365
/**
 * cron: Sun–Thu (Asia/Jerusalem) — due after a new bank / Paperless sync, when the last run stopped half way (partial), or when the
 * last run is ≥ 20 h old. open_tab: any day, when the last run is > 6 h old (or never ran).
 */
export function autoSearchDue(o: { now: Date; lastAutoAt: string | null; lastSyncAt?: string | null; partial?: boolean; trigger: 'cron' | 'open_tab' }): boolean {
  const t = o.now.getTime()
  const last = o.lastAutoAt ? Date.parse(o.lastAutoAt) : null
  if (o.trigger === 'open_tab') return last == null || t - last > OPEN_TAB_STALE_MS
  const dow = jerusalemParts(o.now).dow
  if (dow > 4) return false // Friday / Saturday
  if (o.partial || last == null) return true
  if (o.lastSyncAt && Date.parse(o.lastSyncAt) > last) return true
  return t - last >= AUTO_SEARCH_EVERY_MS
}
/**
 * Which "חסרה חשבונית" charges the automatic run searches: its mail window (txn −30 … +60) is still open today, or the last search
 * ran before the window closed (mail may have arrived since), or it was never searched and is at most 12 months old.
 */
export function autoSearchable(m: { txn_date: string }, lastSearchedAt: string | null | undefined, today: string): boolean {
  const end = addDaysIso(m.txn_date, WINDOW_AFTER_DAYS)
  if (today <= end) return true
  if (!lastSearchedAt) return daysBetween(m.txn_date, today) <= NEVER_SEARCHED_LOOKBACK_DAYS
  return lastSearchedAt.slice(0, 10) < end
}
/** the merchants (merchant_norm) whose known sender domains include the message's sender domain */
export function senderMerchants(fromAddress: string, merchants: { merchant_norm: string; domains: string[] }[]): string[] {
  const dom = baseDomain(((fromAddress ?? '').toLowerCase().split('@')[1] ?? ''))
  if (!dom) return []
  return merchants.filter((x) => x.domains.some((d) => baseDomain(d) === dom)).map((x) => x.merchant_norm)
}

// ── B: the approved per-supplier auto-forward rule ──────────────────────────────
/** the charge amount (incl. VAT) appears with agorot within ±₪1 in the text, or the mailbox index found exactly it in the PDF */
export function exactAmountIn(item: Pick<MailItem, 'amount'>, text: string, indexAmounts: number[] = []): boolean {
  if (indexAmounts.includes(item.amount)) return true
  return extractNumbers(text).some((x) => x.dec && Math.abs(x.ag - item.amount) <= 100)
}
export type AutoForwardCand = {
  status: string; doc_kind?: string | null; prior_forward_at?: string | null; match_reasons?: string[] | null
  attachments?: (Attachment & { kind?: string })[] | null; message_id?: string | null
}
export type AutoForwardCheck = { ok: true } | { ok: false; why: 'no_rule' | 'not_found' | 'no_pdf' | 'prior_forward' | 'not_exact_amount' | 'not_supplier' | 'forwarded' }
/**
 * Only under a rule Oren switched on for this supplier, and only for an EXACT match: found by the supplier (domain / name),
 * the amount ±₪1 (exact_amount), a real PDF attachment, never forwarded before (by the console or by Oren).
 */
export function autoForwardCheck(c: AutoForwardCand | null | undefined, o: { ruleOn: boolean; alreadyForwarded: boolean }): AutoForwardCheck {
  if (!o.ruleOn) return { ok: false, why: 'no_rule' }
  if (!c || c.status !== 'found' || !c.message_id) return { ok: false, why: 'not_found' }
  if (o.alreadyForwarded) return { ok: false, why: 'forwarded' }
  if (c.prior_forward_at) return { ok: false, why: 'prior_forward' }
  const r = c.match_reasons ?? []
  if (!r.includes('domain') && !r.includes('supplier')) return { ok: false, why: 'not_supplier' }
  if (!r.includes('exact_amount')) return { ok: false, why: 'not_exact_amount' }
  const pdf = (c.attachments ?? []).some((a) => classifyAttachment(a) === 'document' && (/\.pdf$/i.test(a.name ?? '') || (a.contentType ?? '').toLowerCase() === 'application/pdf'))
  if (c.doc_kind !== 'document' || !pdf) return { ok: false, why: 'no_pdf' }
  return { ok: true }
}
export const autoForwardLabel = (supplier: string) => `העבר אוטומטית חשבוניות מ-${supplier}`

// ── C: every Paperless answer ─────────────────────────────────────────────────────
export type InboxResult = 'ingested' | 'no_document' | 'duplicate' | 'other'
export const inboxResultOf = (kind: Exclude<ForwardResult, 'pending'>): InboxResult => (kind === 'unknown' ? 'other' : kind)
export const INBOX_RESULT_LABEL: Record<InboxResult, string> = { ingested: 'נקלט', no_document: 'לא נמצא מסמך', duplicate: 'כבר בפייפרלס', other: 'תשובה אחרת' }
const EMAIL_G = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi
const OWN_SYSTEM = /@(mail\.)?paperless\.(tax|co\.il)$/i
/**
 * The original sender, when the notification names it (Paperless's template: "כתובת הדואל ממנה נשלחה ההודעה היא: <address>"; also
 * "מאת" / "מהכתובת" / "from" / "שולח"), else the only address
 * in the text that is not Paperless's own. null when none (Paperless does not always say).
 */
export function notificationSender(text: string): string | null {
  const t = text ?? ''
  const near = t.match(/(?:ממנה נשלחה ההודעה היא|נשלחה ההודעה|מאת|מהכתובת|מהמייל|שולח|השולח|נשלח מ|from)\s*[:\-]?\s*<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i)
  if (near && !OWN_SYSTEM.test(near[1])) return near[1].toLowerCase()
  const all = [...new Set((t.match(EMAIL_G) ?? []).map((a) => a.toLowerCase()).filter((a) => !OWN_SYSTEM.test(a)))]
  return all.length === 1 ? all[0] : null
}
/** the mailbox query for the original e-mail: the sender (or the first file name) in the 3 days up to the notification */
export function originalKql(o: { sender: string | null; files: string[]; notifiedAt: string }): string | null {
  const to = o.notifiedAt.slice(0, 10)
  const from = addDaysIso(to, -3)
  const win = `received>=${from} AND received<=${addDaysIso(to, 1)}`
  if (o.sender) return `from:${o.sender} AND ${win}`
  const f = o.files.map((n) => n.replace(/\.[a-z0-9]+$/i, '').replace(/[^\p{L}\p{N}_-]+/gu, ' ').trim()).find((n) => n.length >= 4)
  return f ? `${f} AND hasattachment:true AND ${win}` : null
}
export type OrigMsg = { id: string; subject: string; fromAddress: string; receivedAt: string; attachmentNames?: string[]; toAddresses?: string[] }
/**
 * The original among the candidates: never Paperless's own notification; received before the notification (≤ 2 min skew) and at most
 * 3 days earlier; a shared file name wins, then the sender, then the nearest time.
 */
export function pickOriginal(msgs: OrigMsg[], o: { files: string[]; sender: string | null; notifiedAt: string }): OrigMsg | null {
  const t = Date.parse(o.notifiedAt)
  const names = new Set(o.files.map((f) => f.toLowerCase()))
  const ok = msgs.filter((m) => !OWN_SYSTEM.test(m.fromAddress) && !/notifications@paperless/i.test(m.fromAddress))
    .filter((m) => { const d = t - Date.parse(m.receivedAt); return d >= -2 * 60_000 && d <= 3 * 86400_000 })
  const score = (m: OrigMsg) => ((m.attachmentNames ?? []).some((a) => names.has(a.toLowerCase())) ? 2 : 0) + (o.sender && m.fromAddress.toLowerCase() === o.sender ? 1 : 0)
  return [...ok].sort((a, b) => score(b) - score(a) || (t - Date.parse(a.receivedAt)) - (t - Date.parse(b.receivedAt)))[0] ?? null
}
export type InboxFix =
  | { kind: 'forward_file'; attachment: string; size: number }
  | { kind: 'open_link'; url: string }
  | { kind: 'ask_pdf'; why: 'images_only' | 'nothing' }
  | { kind: 'not_found' }
/**
 * The fix for an e-mail Paperless said had no document: (1) it HAS a real PDF / document image Paperless skipped → forward only that
 * file; (2) the invoice is a link in the body → open the link (and the supplier's portal); (3) only inline / small images or nothing
 * → ask the supplier for a PDF (a reply DRAFT). No original found → not_found.
 */
export function chooseFix(o: { found: boolean; attachments: Attachment[]; html: string; domains: string[]; sender: string }): InboxFix {
  if (!o.found) return { kind: 'not_found' }
  const docs = o.attachments.filter((a) => classifyAttachment(a) === 'document')
    .sort((a, b) => Number(/\.pdf$/i.test(b.name) || /pdf/i.test(b.contentType ?? '')) - Number(/\.pdf$/i.test(a.name) || /pdf/i.test(a.contentType ?? '')) || (b.size ?? 0) - (a.size ?? 0))
  if (docs[0]) return { kind: 'forward_file', attachment: docs[0].name, size: docs[0].size ?? 0 }
  const url = invoiceLink(o.html, o.domains, o.sender)
  if (url) return { kind: 'open_link', url }
  return { kind: 'ask_pdf', why: o.attachments.some((a) => /^image\//i.test(a.contentType ?? '') || /\.(png|jpe?g|gif|heic)$/i.test(a.name)) ? 'images_only' : 'nothing' }
}
export const FIX_LABEL: Record<InboxFix['kind'], string> = {
  forward_file: 'העבר רק את הקובץ', open_link: 'פתח את הקישור להורדה', ask_pdf: 'בקש PDF מהספק', not_found: 'המייל המקורי לא נמצא בתיבה',
}
/** the reply draft text (never sent by the console) */
export const ASK_PDF_HTML = '<div dir="rtl" style="font-family:Arial,sans-serif">שלום,<br>החשבונית הגיעה בגוף המייל / כתמונה, ומערכת הנהלת החשבונות שלנו קולטת רק קובץ PDF.<br>אשמח לקבל את החשבונית כקובץ PDF מצורף.<br>תודה,<br>BANANI HR</div>'
/** the "פייפרלס — נדחו לאחרונה" list: not ingested, not handled, in the last N days (newest first) */
export function rejectedOpen<T extends { result: string; fix_status: string | null; received_at: string }>(events: T[], nowIso: string, days = 30): T[] {
  const from = Date.parse(nowIso) - days * 86400_000
  return events.filter((e) => e.result !== 'ingested' && !e.fix_status && Date.parse(e.received_at) >= from).sort((a, b) => b.received_at.localeCompare(a.received_at))
}
