// Repair 70 — missing invoices ↔ Oren's mailbox. PURE (no I/O, integer agorot, 'YYYY-MM-DD' strings), shared by the browser
// and the edge function `invoice-mail-search` (copied by scripts/sync-edge-shared.mjs). Contents:
//   • the search: window (txn −30 … +60 days, Repair 85), terms per merchant (name words, learned aliases, known sender domains), the KQL
//   • the scoring of a message against a missing charge + the one-to-one pick (≥ FOUND_SCORE → "נמצאה במייל")
//   • the working-hours rule (Sun–Thu 09:00–17:00 Asia/Jerusalem) and the monthly run time (the 5th 09:30 → next Sun–Thu)
//   • the suggested action per missing line and the e-mail bodies (to Oren: the not-found list; to עידית: the month's draft)

// ── constants ────────────────────────────────────────────────────────────────
export const DEFAULT_PAPERLESS_INBOX = 'bk_lqwrbl0tjn@mail.paperless.tax'
/** the ONLY domain a forward may ever go to (checked server-side on top of the stored address) */
export const PAPERLESS_INBOX_RE = /^[a-z0-9._-]+@mail\.paperless\.tax$/i
export const OREN_EMAIL = 'oren@banani-hr.com'
export const APP_URL = 'https://app.banani-hr.com'
export const WINDOW_BEFORE_DAYS = 30
export const WINDOW_AFTER_DAYS = 60 // Repair 85 (Oren 21/12/2026): −30/+60 (was +45)
export const FOUND_SCORE = 60
export const DOUBLE_CLICK_MS = 30_000
export const MAX_FORWARDS_PER_CLICK = 40
export const INVOICE_KEYWORDS = ['חשבונית', 'קבלה', 'invoice', 'receipt', 'payment', 'תשלום']

// ── dates ────────────────────────────────────────────────────────────────────
const dayNum = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000
export const daysBetween = (a: string, b: string) => dayNum(b) - dayNum(a)
export function addDaysIso(iso: string, n: number): string {
  const d = new Date((dayNum(iso) + n) * 86400000)
  return d.toISOString().slice(0, 10)
}
/** the mail window of one charge: txn_date −30 … +60 days (inclusive; Repair 85 — was +45) */
export const searchWindow = (txnDate: string) => ({ from: addDaysIso(txnDate, -WINDOW_BEFORE_DAYS), to: addDaysIso(txnDate, WINDOW_AFTER_DAYS) })
export const inWindow = (txnDate: string, receivedIso: string) => {
  const d = daysBetween(txnDate, receivedIso.slice(0, 10))
  return d >= -WINDOW_BEFORE_DAYS && d <= WINDOW_AFTER_DAYS
}
export const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
export const mmYyyy = (ym: string) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`
export const prevYm = (ym: string) => { const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }

// ── names ────────────────────────────────────────────────────────────────────
/** Lower-case, Latin + Hebrew letters and digits only (same spirit as expenseMatch.normName). */
export function words(s: string): string[] {
  return (s ?? '').toLowerCase().replace(/["'`׳״]/g, '').replace(/[^a-z0-9א-ת.]+/g, ' ').split(' ')
    .map((w) => w.replace(/^\.+|\.+$/g, '')).filter(Boolean)
}
/** Words that say nothing about the supplier (card-statement noise, legal suffixes, cities, generic bank texts). */
export const GENERIC_WORDS = new Set([
  'בעמ', 'בע', 'מ', 'ltd', 'inc', 'llc', 'pbc', 'gmbh', 'limited', 'co', 'com', 'www', 'ie', 'us', 'uk', 'il', 'nl', 'de', 'tlv', 'ת', 'א', 'תא',
  'ישראל', 'israel', 'חברת', 'חברה', 'קבוצת', 'רשת', 'the', 'and', 'של', 'paypal', 'sub', 'pro', 'team', 'bill', 'msbill.info', 'info',
  'העברה', 'באינטרנט', 'העב.מידית', 'מידית', 'פירעון', 'שיק', 'bit', 'ב', 'בנהפ', 'הו"ק', 'הוק', 'הרשאה', 'תשלום', 'חיוב', 'קפה', 'סופר',
  'group', 'administrative', 'exchange', 'recipients', 'תל', 'אביב', 'ירושלים', 'חיפה', 'נתניה', 'פתח', 'תקוה', 'תקווה', 'סניף', 'online', 'store', 'shop', 'city', 'center', 'מרכז', 'חנות',
])
/** Known invoice senders: a word of the merchant → the sender domains. Extended freely; matching is by "domain ends with". */
export const KNOWN_SENDERS: { match: RegExp; domains: string[]; name: string }[] = [
  { match: /anthropic|claude/, domains: ['anthropic.com', 'mail.anthropic.com', 'stripe.com'], name: 'Anthropic' },
  { match: /שקנאי|דרושים|drushim/, domains: ['drushim.co.il', 'shkenai.co.il', 'shkenai.net'], name: 'דרושים (שקנאי)' },
  { match: /alljobs|אולג'ובס|אולגובס/, domains: ['alljobs.co.il'], name: 'AllJobs' },
  { match: /linkedin/, domains: ['linkedin.com'], name: 'LinkedIn' },
  { match: /\bhot\b|הוט/, domains: ['hot.net.il', 'hotmobile.co.il', 'hot-info.net.il'], name: 'HOT' },
  { match: /microsoft|msbill/, domains: ['microsoft.com', 'microsoftonline.com', 'email.microsoft.com'], name: 'Microsoft' },
  { match: /apple|itunes|icloud/, domains: ['apple.com', 'email.apple.com', 'itunes.com'], name: 'Apple' },
  { match: /perplexity/, domains: ['perplexity.ai'], name: 'Perplexity' },
  { match: /סלקום|cellcom/, domains: ['cellcom.co.il', 'cellcominv.co.il'], name: 'סלקום' },
  { match: /פלאפון|pelephone/, domains: ['pelephone.co.il'], name: 'פלאפון' },
  { match: /higgsfield/, domains: ['higgsfield.ai'], name: 'Higgsfield' },
  { match: /calendarbridge/, domains: ['calendarbridge.com'], name: 'CalendarBridge' },
  { match: /פייפרלס|paperless/, domains: ['paperless.co.il', 'paperless.tax'], name: 'פייפרלס' },
  { match: /wolt|וולט/, domains: ['wolt.com'], name: 'Wolt' },
  { match: /ksp/, domains: ['ksp.co.il'], name: 'KSP' },
  { match: /ikea|איקאה/, domains: ['ikea.co.il', 'ikea.com'], name: 'IKEA' },
  { match: /airalo/, domains: ['airalo.com'], name: 'Airalo' },
  { match: /bunnycdn|bunny/, domains: ['bunny.net'], name: 'bunny.net' },
  { match: /google/, domains: ['google.com'], name: 'Google' },
  { match: /canva/, domains: ['canva.com'], name: 'Canva' },
  { match: /openai|chatgpt/, domains: ['openai.com', 'stripe.com'], name: 'OpenAI' },
  { match: /zoom/, domains: ['zoom.us'], name: 'Zoom' },
  { match: /wix/, domains: ['wix.com'], name: 'Wix' },
  { match: /monday/, domains: ['monday.com'], name: 'monday.com' },
  { match: /פז|yellow|יילו/, domains: ['paz.co.il', 'yellow.co.il'], name: 'פז' },
  { match: /מקס טרוול|max travel/, domains: ['max.co.il'], name: 'מקס' },
  { match: /מכבי/, domains: ['maccabi4u.co.il'], name: 'מכבי' },
  { match: /עידית|גולריז/, domains: [], name: 'עידית גולריז' },
]
export const knownSenderOf = (text: string) => KNOWN_SENDERS.find((k) => k.match.test((text ?? '').toLowerCase())) ?? null

export type MailItem = {
  id: string // movement id
  txn_date: string
  description: string
  merchant_norm: string
  amount: number // agorot, incl. VAT, > 0
  source: string
  account_ref: string
  category: string | null
  original_amount?: number | null // agorot, in original_currency
  original_currency?: string | null
}
export type SearchTerms = { names: string[]; domains: string[] }
/** The words + domains a merchant is searched by: its own meaningful words (≥ 3 letters), the learned aliases' supplier names, the known domains. */
export function termsFor(item: Pick<MailItem, 'description' | 'merchant_norm'>, aliasNames: string[] = []): SearchTerms {
  const names = new Set<string>()
  const add = (s: string) => {
    for (const w of words(s)) {
      if (w.length < 3 || GENERIC_WORDS.has(w) || /^\d+$/.test(w) || w.includes('.')) continue
      names.add(w)
    }
  }
  add(item.merchant_norm); add(item.description)
  for (const a of aliasNames) add(a)
  const k = knownSenderOf(`${item.merchant_norm} ${item.description}`)
  return { names: [...names].slice(0, 4), domains: k ? k.domains : [] }
}
/** amount variants as they appear in mail: 6404 · 6,404 · 6404.00 · 6,404.00 (and the ex-VAT amount) */
export function amountStrings(ag: number): string[] {
  const out = new Set<string>()
  const i = Math.floor(ag / 100), f = ag % 100
  const comma = i.toLocaleString('en-US')
  out.add(`${i}.${String(f).padStart(2, '0')}`); out.add(`${comma}.${String(f).padStart(2, '0')}`)
  if (f === 0) { out.add(String(i)); out.add(comma) }
  return [...out]
}
/** Graph $search (KQL) for one merchant over [from, to]: attachments only, a supplier term (or, for a generic merchant, the amount). */
export function buildKql(t: SearchTerms, from: string, to: string, amounts: number[] = []): string | null {
  const sup = [...t.names, ...t.domains.map((d) => `from:${d}`)]
  let what: string
  if (sup.length) what = `(${sup.join(' OR ')})`
  else {
    const a = [...new Set(amounts.flatMap(amountStrings))].slice(0, 6)
    if (!a.length) return null
    what = `(${a.join(' OR ')}) AND (${INVOICE_KEYWORDS.join(' OR ')})`
  }
  return `${what} AND hasattachment:true AND received>=${from} AND received<=${to}`
}

/**
 * Repair 73 follow-up: the same supplier search narrowed to ONE amount — the mailbox index also reads the text inside PDF
 * attachments, so a message it returns carries that amount even when subject / preview / file names don't (HOT's monthly bill:
 * an empty body + 63538990_YYYYMM.pdf). Only for a merchant with supplier terms; null otherwise.
 */
export function buildAmountKql(t: SearchTerms, from: string, to: string, amount: number): string | null {
  const sup = [...t.names, ...t.domains.map((d) => `from:${d}`)]
  if (!sup.length || amount < 2000) return null
  const a = amountStrings(amount).filter((x) => x.includes('.'))
  return `(${sup.join(' OR ')}) AND (${a.join(' OR ')}) AND hasattachment:true AND received>=${from} AND received<=${to}`
}
/** the distinct amounts of a group worth an amount search (at most 3 per merchant — one Graph call each) */
export const amountSearchAmounts = (items: Pick<MailItem, 'amount'>[]): number[] => [...new Set(items.map((i) => i.amount))].filter((x) => x >= 2000).slice(0, 3)

// ── amounts in text ──────────────────────────────────────────────────────────
/** dates (13/10/2026, 2026-10-13, 13.10.26) and times (09:30) are not amounts */
const stripDates = (t: string) => (t ?? '').replace(/\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}/g, ' ').replace(/\d{1,2}:\d{2}(:\d{2})?/g, ' ')
/** every number in a text (not glued to letters, dates removed): agorot + whether it had decimals */
export function extractNumbers(text: string): { ag: number; dec: boolean }[] {
  const out: { ag: number; dec: boolean }[] = []
  const re = /(?<![\p{L}\d.,_])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![\d\p{L}_])/gu
  for (const m of stripDates(text).matchAll(re)) {
    const i = Number(m[1].replace(/,/g, ''))
    if (!Number.isFinite(i) || i > 10_000_000) continue
    out.push({ ag: i * 100 + Number(((m[2] ?? '') + '00').slice(0, 2)), dec: m[2] != null })
  }
  return out
}
/** every number in a text as agorot ("1,234.50" → 123450, "₪ 99.9" → 9990, "335" → 33500) */
export const extractAmounts = (text: string): number[] => extractNumbers(text).map((x) => x.ag)
/**
 * the amount (incl. VAT), the amount before VAT, or the foreign-currency amount (±1%) is in the text.
 * A number WITH decimals matches within ₪1; a whole number only when it equals the amount rounded to the shekel and the amount
 * is at least ₪20 (small whole numbers — "image007", "10 items" — are everywhere).
 */
export function amountInText(item: Pick<MailItem, 'amount' | 'original_amount' | 'original_currency'>, text: string, vatBp = 1800): boolean {
  const xs = extractNumbers(text)
  if (!xs.length) return false
  const exVat = Math.round((item.amount * 10000) / (10000 + vatBp))
  const fx = item.original_currency && item.original_currency !== 'ILS' && item.original_amount ? item.original_amount : null
  const near = (x: { ag: number; dec: boolean }, want: number) => x.dec ? Math.abs(x.ag - want) <= 100 : want >= 2000 && x.ag === Math.round(want / 100) * 100
  return xs.some((x) => near(x, item.amount) || near(x, exVat) || (fx != null && x.dec && x.ag > 0 && Math.abs(x.ag - fx) * 100 <= fx))
}

// ── scoring ──────────────────────────────────────────────────────────────────
export type MailMessage = {
  id: string
  subject: string
  fromAddress: string
  fromName: string
  receivedAt: string // ISO
  bodyPreview: string
  attachmentNames: string[] // may be empty until listed
  hasAttachments: boolean
  webLink?: string | null
  /** Repair 73: recipients + conversation (a message Oren already sent to the Paperless inbox) */
  toAddresses?: string[]
  conversationId?: string | null
  /** Repair 73 follow-up: amounts (agorot) the mailbox index found in this message, attachments included (buildAmountKql) */
  indexAmounts?: number[]
}
export type Scored = { score: number; reasons: string[] }
const domainOf = (addr: string) => (addr ?? '').toLowerCase().split('@')[1] ?? ''
/** a document file (signature images — image001.png, ~WRD0000.jpg, Outlook-… — are not) */
const isDocName = (n: string) => /\.(pdf|png|jpe?g|heic|tiff?)$/i.test(n) && !/^(image\d+|~wrd\d+|outlook-)/i.test(n)
const isEmail = (a: string) => /^[^@\s/]+@[^@\s]+$/.test(a ?? '')
/** a supplier word appears as a word (or a ≥4-letter word prefix) — never as a substring inside another word */
export function hasWord(hay: string, n: string): boolean {
  return words(hay).some((w) => w === n || (n.length >= 4 && w.startsWith(n)) || (w.length >= 4 && n.startsWith(w)))
}
/**
 * 0…100. supplier: the sender's domain is the supplier's 45, or its name as a word in sender name / subject / file names 40 ·
 * amount in subject / preview / file names, or found by the mailbox index in the message incl. its PDF (indexAmounts) 35 ·
 * an invoice word 10 · a PDF / image attached 5 · date: ≤3 days 10, ≤10 days 6, ≤30 days 3. No attachment → 0.
 * Outside the −30/+60 window → 0.
 */
export function scoreMessage(item: MailItem, t: SearchTerms, msg: MailMessage, vatBp = 1800): Scored {
  const reasons: string[] = []
  if (!msg.hasAttachments || !inWindow(item.txn_date, msg.receivedAt)) return { score: 0, reasons: ['outside'] }
  if (msg.attachmentNames.length && !msg.attachmentNames.some(isDocName)) return { score: 0, reasons: ['no_document'] }
  let s = 0
  const dom = isEmail(msg.fromAddress) ? domainOf(msg.fromAddress) : ''
  const hay = `${msg.fromName} ${isEmail(msg.fromAddress) ? msg.fromAddress.split('@')[0] : ''} ${msg.subject} ${msg.attachmentNames.join(' ')}`
  if (dom && t.domains.some((d) => dom === d || dom.endsWith('.' + d))) { s += 45; reasons.push('domain') }
  else if (t.names.some((n) => hasWord(hay, n) || (dom && hasWord(dom.replace(/\./g, ' '), n)))) { s += 40; reasons.push('supplier') }
  if (amountInText(item, `${msg.subject} ${msg.bodyPreview} ${msg.attachmentNames.join(' ')}`, vatBp) || (msg.indexAmounts ?? []).includes(item.amount)) { s += 35; reasons.push('amount') }
  const text = `${msg.subject} ${msg.attachmentNames.join(' ')}`.toLowerCase()
  if (INVOICE_KEYWORDS.some((k) => text.includes(k)) || /חשבונית|קבלה|invoice|receipt/.test(msg.bodyPreview.toLowerCase())) { s += 10; reasons.push('keyword') }
  if (msg.attachmentNames.some(isDocName)) { s += 5; reasons.push('document') }
  const d = Math.abs(daysBetween(item.txn_date, msg.receivedAt.slice(0, 10)))
  if (d <= 3) s += 10; else if (d <= 10) s += 6; else if (d <= 30) s += 3
  reasons.push(`days:${d}`)
  return { score: Math.min(100, s), reasons }
}
export type MailPick = { itemId: string; msg: MailMessage; score: number; reasons: string[] } | { itemId: string; msg: null; score: number; reasons: string[] }
/**
 * One merchant's charges × the messages found for it → one best message per charge, one-to-one (two Claude charges never share
 * one receipt). Highest score first, then the nearest date. A charge whose best is below FOUND_SCORE keeps its best score with msg null.
 */
export function pickBest(items: MailItem[], t: SearchTerms, msgs: MailMessage[], vatBp = 1800): MailPick[] {
  const pairs: { item: MailItem; msg: MailMessage; sc: Scored; dist: number }[] = []
  for (const item of items) for (const msg of msgs) {
    const sc = scoreMessage(item, t, msg, vatBp)
    if (sc.score <= 0) continue
    pairs.push({ item, msg, sc, dist: Math.abs(daysBetween(item.txn_date, msg.receivedAt.slice(0, 10))) })
  }
  pairs.sort((a, b) => b.sc.score - a.sc.score || a.dist - b.dist || b.item.amount - a.item.amount || a.msg.id.localeCompare(b.msg.id))
  const usedMsg = new Set<string>(), done = new Map<string, MailPick>()
  for (const p of pairs) {
    if (done.has(p.item.id)) continue
    if (p.sc.score < FOUND_SCORE) continue
    if (usedMsg.has(p.msg.id)) continue
    usedMsg.add(p.msg.id)
    done.set(p.item.id, { itemId: p.item.id, msg: p.msg, score: p.sc.score, reasons: p.sc.reasons })
  }
  return items.map((it) => done.get(it.id) ?? (() => {
    const best = pairs.find((p) => p.item.id === it.id)
    return { itemId: it.id, msg: null, score: best?.sc.score ?? 0, reasons: best?.sc.reasons ?? [] }
  })())
}

// ── working hours (Sun–Thu 09:00–17:00 Asia/Jerusalem) ───────────────────────
const TZ = 'Asia/Jerusalem'
/** wall-clock parts in Jerusalem: y, m (1-12), d, hh, mm, dow (0 = Sunday) */
export function jerusalemParts(at: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' })
    .formatToParts(at).map((x) => [x.type, x.value]))
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), hh: Number(p.hour) % 24, mm: Number(p.minute), dow }
}
export const jerusalemDate = (at: Date) => { const p = jerusalemParts(at); return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` }
/** the UTC instant of a Jerusalem wall time (DST-safe: two correction passes) */
export function jerusalemTime(iso: string, hh: number, mm: number): Date {
  const y = Number(iso.slice(0, 4)), mo = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10))
  const want = Date.UTC(y, mo - 1, d, hh, mm)
  let t = want - 2 * 3600000
  for (let k = 0; k < 3; k++) {
    const p = jerusalemParts(new Date(t))
    const got = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm)
    t += want - got
  }
  return new Date(t)
}
const dowOf = (iso: string) => new Date(dayNum(iso) * 86400000).getUTCDay()
export const isWorkday = (iso: string) => dowOf(iso) <= 4
export const WORK_START = 9 * 60, WORK_END = 17 * 60
export function isWorkingTime(at: Date): boolean {
  const p = jerusalemParts(at)
  const min = p.hh * 60 + p.mm
  return p.dow <= 4 && min >= WORK_START && min < WORK_END
}
/** now when inside Sun–Thu 09:00–17:00, else the next window's opening (09:00 of the next Sun–Thu) */
export function nextWorkingSlot(at: Date): Date {
  if (isWorkingTime(at)) return at
  const p = jerusalemParts(at)
  let iso = jerusalemDate(at)
  if (!(isWorkday(iso) && p.hh * 60 + p.mm < WORK_START)) iso = addDaysIso(iso, 1)
  while (!isWorkday(iso)) iso = addDaysIso(iso, 1)
  return jerusalemTime(iso, 9, 0)
}
/** the monthly automatic run of month `ym` (it covers the PREVIOUS month): the 5th at 09:30, or the next Sun–Thu at 09:30 */
export function monthlyRunAt(ym: string): Date {
  let iso = `${ym}-05`
  while (!isWorkday(iso)) iso = addDaysIso(iso, 1)
  return jerusalemTime(iso, 9, 30)
}
/** Is the monthly run due at `at`? Returns the month it covers (previous month) or null. Never twice for the same run month. */
export function monthlyRunDue(at: Date, lastRunMonth: string | null): { runMonth: string; covers: string } | null {
  const ym = jerusalemDate(at).slice(0, 7)
  if (lastRunMonth === ym) return null
  if (at.getTime() < monthlyRunAt(ym).getTime()) return null
  if (!isWorkingTime(at)) return null
  return { runMonth: ym, covers: prevYm(ym) }
}
export function stampJerusalem(at: Date): string {
  const p = jerusalemParts(at)
  return `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}/${p.y} ${String(p.hh).padStart(2, '0')}:${String(p.mm).padStart(2, '0')}`
}

// ── suggested action per missing line ───────────────────────────────────────
export type SuggestedAction = 'request' | 'private' | 'no_invoice'
export const ACTION_LABEL: Record<SuggestedAction, string> = { request: 'בקש מהספק', private: 'סמן פרטי', no_invoice: 'לא דורש חשבונית' }
const PRIVATE_LIKE = ['מסעדות וכיבוד', 'נסיעות, טיסות ובילוי', 'נסיעות טיסות ובילוי']
const NO_INVOICE_CAT = ['ביטוחים (לבדיקת כפילויות)']
const NO_INVOICE_DESC = /ביטוח|קופת חולים|מכבי שירותי|כללית|מאוחדת|לאומית|עיריית|ארנונה|קנס|אגרה|תרומה/
export function suggestedAction(it: Pick<MailItem, 'description' | 'merchant_norm' | 'category'>): SuggestedAction {
  const text = `${it.merchant_norm} ${it.description}`.toLowerCase()
  if (knownSenderOf(text)) return 'request'
  if (it.category && NO_INVOICE_CAT.includes(it.category)) return 'no_invoice'
  if (NO_INVOICE_DESC.test(text)) return 'no_invoice'
  if (it.category && PRIVATE_LIKE.includes(it.category)) return 'private'
  return 'request'
}
/** suppliers that usually send invoices by mail: a known sender, or one found in the mailbox before */
export const sendsByMail = (it: Pick<MailItem, 'description' | 'merchant_norm'>, foundBefore: Set<string>) => !!knownSenderOf(`${it.merchant_norm} ${it.description}`) || foundBefore.has(it.merchant_norm)

// ── e-mail bodies ────────────────────────────────────────────────────────────
const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const money = (ag: number) => ILS.format(ag / 100)
const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
export const money0 = (ag: number) => ILS0.format(Math.round(ag / 100))
export const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const PROVIDER: Record<string, string> = { max: 'מקס', cal: 'כאל', amex: 'אמריקן אקספרס' }
export const payerOf = (m: Pick<MailItem, 'source' | 'account_ref'>) => (m.source === 'bank' ? 'בנק' : `${PROVIDER[m.source] ?? m.source} ${m.account_ref}`)
const WRAP = (inner: string) => `<div dir="rtl" style="direction:rtl;text-align:right;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${inner}</div>`
const TH = 'style="text-align:right;padding:4px 8px;border-bottom:1px solid #ccc;background:#f4f4f5;font-weight:600"'
const TD = 'style="text-align:right;padding:4px 8px;border-bottom:1px solid #eee;vertical-align:top"'
const TDN = 'style="text-align:right;padding:4px 8px;border-bottom:1px solid #eee;vertical-align:top;white-space:nowrap;direction:ltr;unicode-bidi:embed"'
function table(head: string[], rows: string[][], numCols: number[] = []): string {
  return `<table dir="rtl" style="border-collapse:collapse;margin:4px 0 14px 0;font-size:13px">` +
    `<thead><tr>${head.map((h) => `<th ${TH}>${esc(h)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td ${numCols.includes(i) ? TDN : TD}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}
export const deepLink = (month: string, movementId: string) => `${APP_URL}/cashflow?tab=recon&rm=${month}&row=${movementId}`

export type MissingLine = MailItem & { request?: string | null }
/** plain ₪ for subjects (no bidi marks): ₪6,713 */
export const shekel0 = (ag: number) => `₪${Math.round(ag / 100).toLocaleString('en-US')}`
export const missingSubject = (month: string, n: number, vatAtRisk: number) => `חשבוניות חסרות — ${mmYyyy(month)} (${n} · מע"מ בסיכון ${shekel0(vatAtRisk)})`
/** D — ONE message to Oren: what was NOT found in the mailbox (sorted by amount) + a suggested action and a deep link per line. */
export function missingListHtml(o: { month: string; lines: MissingLine[]; vatAtRisk: number; foundWaiting?: number; reconUrl?: string }): string {
  const lines = [...o.lines].sort((a, b) => b.amount - a.amount || a.txn_date.localeCompare(b.txn_date))
  const total = lines.reduce((s, x) => s + x.amount, 0)
  const head = `<p style="margin:0 0 10px 0">${lines.length ? `${lines.length} חיובים של ${mmYyyy(o.month)} בלי חשבונית ולא נמצאה להם חשבונית במייל — סה"כ ${esc(money(total))}, מע"מ תשומות בסיכון ${esc(money(o.vatAtRisk))}.` : `אין חיובים של ${mmYyyy(o.month)} שחסרה להם חשבונית ולא נמצאה במייל.`}</p>`
  const waiting = o.foundWaiting ? `<p style="margin:0 0 10px 0"><b>${o.foundWaiting} חשבוניות נמצאו במייל — מחכות לאישור שלך להעברה לפייפרלס.</b> <a href="${esc(o.reconUrl ?? `${APP_URL}/cashflow?tab=recon&rm=${o.month}`)}">פתח בהתאמת הוצאות</a></p>` : ''
  const rows = lines.map((x) => [
    esc(x.description.trim()), esc(dmy(x.txn_date)), esc(payerOf(x)), esc(money(x.amount)), esc(x.category ?? '—'),
    `${esc(ACTION_LABEL[suggestedAction(x)])} · <a href="${esc(deepLink(o.month, x.id))}">פתח</a>`,
  ])
  const reqs = lines.filter((x) => x.request).map((x) => `<p style="margin:0 0 4px 0;font-weight:600">${esc(x.description.trim())} · ${esc(dmy(x.txn_date))} · ${esc(money(x.amount))}</p><pre dir="rtl" style="white-space:pre-wrap;font-family:Arial,Helvetica,sans-serif;background:#f8f8f8;border:1px solid #eee;padding:8px;margin:0 0 12px 0">${esc(x.request!)}</pre>`).join('')
  return WRAP(head + waiting + (rows.length ? table(['ספק', 'תאריך', 'כרטיס/בנק', 'סכום', 'קטגוריה', 'פעולה מוצעת'], rows, [3]) : '') +
    (reqs ? `<p style="margin:12px 0 6px 0;font-weight:600">נוסח בקשה מוכן לספקים ששולחים חשבוניות במייל:</p>${reqs}` : '') +
    `<p style="margin:12px 0 0 0;color:#666;font-size:12px">נשלח אוטומטית מ-BHR Console · התאמת הוצאות</p>`)
}

export type IditLine = { date: string; name: string; amount: number }
export type IditDraft = {
  month: string
  business: number
  documented: number
  pct: number
  vatBefore: number
  vatAfter: number
  forwardedToday: IditLine[]
  privates: IditLine[]
  noPayment: IditLine[]
  stillMissing: number
  missingKartesset: string[] // 'YYYY-MM'
  /** Repair 72: Oren's notes on charges of the month + the console's check result ("הערות שלי") */
  notes?: { date: string; name: string; amount: number; note: string; result: string }[]
}
export const iditSubject = (month: string) => `BANANI HR | התאמת הוצאות ${mmYyyy(month)}`
export const iditPdfName = (month: string) => `התאמת הוצאות ${month.slice(5, 7)}-${month.slice(0, 4)} - סיכום לעידית.pdf`
/** C — the draft to עידית (Hebrew, RTL, short, Oren's tone, no emoji). Oren reviews and sends it himself from Outlook. */
export function iditDraftHtml(d: IditDraft): string {
  const p = (s: string) => `<p style="margin:0 0 10px 0">${s}</p>`
  const t = (rows: IditLine[]) => table(['ספק', 'תאריך', 'סכום'], rows.map((r) => [esc(r.name), esc(dmy(r.date)), esc(money(r.amount))]), [2])
  let h = p('היי עידית,') + p(`מצרף את התאמת ההוצאות של ${mmYyyy(d.month)}.`)
  h += p(`חיובים עסקיים בחודש: ${esc(money(d.business))} · מתועדים בפייפרלס: ${esc(money(d.documented))} (${d.pct}%).<br>מע"מ תשומות בסיכון: ${esc(money(d.vatBefore))}${d.vatAfter !== d.vatBefore ? ` — אחרי החשבוניות שהועברו היום: ${esc(money(d.vatAfter))}` : ''}.`)
  if (d.forwardedToday.length) h += p(`<b>הועברו היום לפייפרלס: ${d.forwardedToday.length} חשבוניות</b>`) + t(d.forwardedToday)
  if (d.privates.length) h += p('<b>הוצאות פרטיות שחויבו בכרטיס העסקי</b> (לרישום כמשיכת בעלים):') + t(d.privates)
  if (d.noPayment.length) h += p('<b>הוצאות בפייפרלס שלא מצאנו להן תשלום</b> (בחשבון העסקי או בכרטיסים העסקיים):') + t(d.noPayment)
  if (d.stillMissing > 0) h += p(`עדיין חסרות ${d.stillMissing} חשבוניות — אני מטפל.`)
  if (d.notes?.length) h += p('<b>הערות שלי</b>') + table(['ספק', 'תאריך', 'סכום', 'הערה', 'בדיקה'], d.notes.map((r) => [esc(r.name), esc(dmy(r.date)), esc(money(r.amount)), esc(r.note), esc(r.result)]), [2])
  for (const m of d.missingKartesset) h += p(`אשמח לכרטסת ההוצאות של ${mmYyyy(m)}.`)
  h += p('הסיכום המלא מצורף כ-PDF.') + p('תודה,<br>אורן')
  return WRAP(h)
}
/** a message from עידית that carries the כרטסת of month `ym` (subject or file name mentions כרטסת + the month) */
export function isKartessetFor(msg: Pick<MailMessage, 'subject' | 'attachmentNames'>, ym: string): boolean {
  const text = `${msg.subject} ${msg.attachmentNames.join(' ')}`
  if (!/כרטסת|כרטיסי? ?הנהלת|kartes/i.test(text)) return false
  const y = ym.slice(0, 4), yy = ym.slice(2, 4), m = Number(ym.slice(5, 7)), mm = ym.slice(5, 7)
  const HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'][m - 1]
  const pats = [`${mm}/${y}`, `${m}/${y}`, `${mm}/${yy}`, `${m}/${yy}`, `${mm}-${y}`, `${m}-${y}`, `${mm}.${y}`, `${m}.${y}`, `${mm}.${yy}`, `${y}-${mm}`, `${y}${mm}`, `${mm}${y}`]
  return pats.some((x) => new RegExp(`(^|[^0-9])${x.replace(/[./-]/g, '\\$&')}([^0-9]|$)`).test(text)) || (text.includes(HE) && (text.includes(y) || text.includes(yy)))
}
