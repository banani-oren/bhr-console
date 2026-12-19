// Repair 82 Part B — "בקש חשבונית מהספק": who at the supplier can give us the missing document, and the e-mail itself.
// Pure (shared with invoice-mail-search via sync:edge; `npm run test:supplier-contact`). The console only PREPARES a draft in
// Oren's Outlook Drafts — it never sends (Oren sends it himself, Sun–Thu 09:00–17:00).
//
// Channel per supplier, in this order: (1) the mailbox — an address that sent invoices / receipts > its Reply-To > a billing@ /
// invoices@ / accounts@ address of the same domain > support@ / service@ (never a no-reply address as the recipient — it only
// tells the domain); (2) the Paperless supplier card (documents.search exposes no supplier e-mail — verified 19/12/2026); (3) the
// supplier's own site (plain server-side fetch; only addresses on the supplier's own domain); (4) self-service portals (Apple,
// Microsoft, …) → "הורד מהאזור האישי" + the billing URL + steps, no e-mail; (5) nothing → Oren types the address.

export type ContactChannel = 'email' | 'portal' | 'none'
export type ContactSource = 'mailbox' | 'reply_to' | 'domain' | 'paperless' | 'web' | 'portal_list' | 'manual'
export type SupplierContact = {
  supplier_key: string
  supplier_name?: string | null
  channel: ContactChannel
  address?: string | null
  url?: string | null
  steps?: string[] | null
  source: ContactSource
  source_detail?: string | null
  /** 'YYYY-MM-DD' — the mail the address was found in */
  source_date?: string | null
  confidence: number
  foreign_supplier?: boolean
}

// ── (4) self-service portals: no point e-mailing — the document is in the personal area ──
export type Portal = { name: string; match: RegExp; url: string; steps: string[] }
export const PORTALS: Portal[] = [
  { name: 'Apple', match: /\bapple\b|itunes|icloud|app store/, url: 'https://reportaproblem.apple.com/', steps: ['היכנס עם ה-Apple ID של העסק', 'בחר את הרכישה לפי התאריך והסכום', 'שמור את הקבלה כ-PDF והעלה לפייפרלס'] },
  { name: 'Microsoft', match: /microsoft|msbill|office ?365|xbox/, url: 'https://admin.microsoft.com/Adminportal/Home#/billoverview', steps: ['מרכז הניהול של Microsoft 365 ← חיוב ← חשבונות ותשלומים', 'בחר את החשבונית לפי התאריך', 'הורד PDF והעלה לפייפרלס'] },
  { name: 'LinkedIn', match: /linkedin/, url: 'https://www.linkedin.com/mypreferences/d/manage-purchases', steps: ['הגדרות ← רכישות וחיובים', 'בחר את החיוב לפי התאריך', 'הורד את הקבלה והעלה לפייפרלס'] },
  { name: 'Google', match: /\bgoogle\b|youtube|gsuite|workspace/, url: 'https://payments.google.com/gp/w/home/activity', steps: ['Google Payments ← פעילות', 'בחר את החיוב', 'הורד את החשבונית והעלה לפייפרלס'] },
  { name: 'OpenAI', match: /openai|chatgpt/, url: 'https://chatgpt.com/#settings/Account', steps: ['הגדרות ← חשבון ← ניהול מנוי', 'היסטוריית חשבוניות ← בחר לפי התאריך', 'הורד PDF והעלה לפייפרלס'] },
  { name: 'Anthropic', match: /anthropic|claude/, url: 'https://claude.ai/settings/billing', steps: ['הגדרות ← חיוב (Billing)', 'Invoices ← בחר לפי התאריך', 'הורד PDF והעלה לפייפרלס'] },
  { name: 'Wolt', match: /wolt|וולט/, url: 'https://wolt.com/he/me/order-history', steps: ['היסטוריית הזמנות', 'בחר את ההזמנה לפי התאריך והסכום', 'הורד את הקבלה והעלה לפייפרלס'] },
  { name: 'IKEA', match: /ikea|איקאה/, url: 'https://www.ikea.co.il/myaccount/orders', steps: ['החשבון שלי ← ההזמנות שלי', 'בחר את ההזמנה', 'הורד את החשבונית והעלה לפייפרלס'] },
  { name: 'KSP', match: /\bksp\b|קיי אס פי/, url: 'https://ksp.co.il/web/my_account', steps: ['האזור האישי ← ההזמנות שלי', 'בחר את ההזמנה', 'הורד את החשבונית והעלה לפייפרלס'] },
  { name: 'Meta', match: /facebook|\bmeta\b|instagram|\bfb\b/, url: 'https://business.facebook.com/billing_hub/payment_activity', steps: ['Billing Hub ← פעילות תשלומים', 'בחר את החיוב', 'הורד את הקבלה והעלה לפייפרלס'] },
  { name: 'Amazon', match: /amazon|\baws\b|amzn/, url: 'https://www.amazon.com/gp/your-account/order-history', steps: ['Your Orders', 'Invoice ליד ההזמנה', 'הורד PDF והעלה לפייפרלס'] },
  { name: 'bunny.net', match: /bunny/, url: 'https://dash.bunny.net/account/billing', steps: ['Account ← Billing', 'Invoices ← בחר לפי התאריך', 'הורד PDF והעלה לפייפרלס'] },
  { name: 'Perplexity', match: /perplexity/, url: 'https://www.perplexity.ai/settings/account', steps: ['הגדרות ← חשבון ← ניהול מנוי', 'Invoices ← בחר לפי התאריך', 'הורד PDF והעלה לפייפרלס'] },
  { name: 'Telegram', match: /telegram|טלגרם/, url: 'https://t.me/PremiumBot', steps: ['הקבלה נשלחת באפליקציית טלגרם ← הגדרות ← Telegram Premium', 'או בחנות האפליקציות שדרכה שולם', 'שמור כ-PDF והעלה לפייפרלס'] },
  { name: 'Canva', match: /canva/, url: 'https://www.canva.com/settings/purchase-history', steps: ['הגדרות ← היסטוריית רכישות', 'בחר את החיוב', 'הורד את החשבונית והעלה לפייפרלס'] },
  { name: 'Zoom', match: /\bzoom\b/, url: 'https://zoom.us/billing', steps: ['Account Management ← Billing ← Invoice History', 'בחר את החיוב', 'הורד PDF והעלה לפייפרלס'] },
  { name: 'Higgsfield', match: /higgsfield/, url: 'https://higgsfield.ai/profile', steps: ['פרופיל ← Subscription / Billing', 'בחר את החיוב', 'הורד את הקבלה והעלה לפייפרלס'] },
  { name: 'CalendarBridge', match: /calendarbridge/, url: 'https://calendarbridge.com/account', steps: ['Account ← Billing', 'בחר את החיוב', 'הורד את הקבלה והעלה לפייפרלס'] },
  { name: 'Airalo', match: /airalo/, url: 'https://www.airalo.com/profile/orders', steps: ['פרופיל ← הזמנות', 'בחר את ההזמנה', 'הורד את הקבלה והעלה לפייפרלס'] },
  { name: 'Wix', match: /\bwix\b/, url: 'https://manage.wix.com/account/billing-history', steps: ['Billing & Payments ← היסטוריית חיובים', 'בחר את החיוב', 'הורד את החשבונית והעלה לפייפרלס'] },
  { name: 'monday.com', match: /monday/, url: 'https://auth.monday.com/admin/billing', steps: ['Admin ← Billing ← Invoices', 'בחר את החיוב', 'הורד PDF והעלה לפייפרלס'] },
]
export const portalFor = (text: string): Portal | null => PORTALS.find((p) => p.match.test((text ?? '').toLowerCase())) ?? null

// ── (1) the mailbox ──
export const NO_REPLY_RE = /(^|[._+-])(no[-_]?reply|do[-_]?not[-_]?reply|donotreply|noreply|mailer-daemon|postmaster|bounces?)([._+-]|@)/i
export const isNoReply = (addr: string) => NO_REPLY_RE.test((addr ?? '').toLowerCase())
const EMAIL_RE = /^[^@\s<>"']+@[^@\s<>"']+\.[a-z]{2,}$/i
export const isEmail = (s: string) => EMAIL_RE.test((s ?? '').trim())
export const domainOf = (addr: string) => (addr ?? '').trim().toLowerCase().split('@')[1] ?? ''
/** a.b.example.co.il → example.co.il (keeps the registrable part for .co.il / .org.il / .ac.il / .com …) */
export function baseDomain(d: string): string {
  const parts = (d ?? '').toLowerCase().split('.').filter(Boolean)
  if (parts.length <= 2) return parts.join('.')
  const sl = parts.at(-2)!
  return (['co', 'org', 'ac', 'gov', 'net', 'muni', 'com'].includes(sl) && parts.at(-1)!.length === 2) ? parts.slice(-3).join('.') : parts.slice(-2).join('.')
}
export const sameSite = (a: string, b: string) => !!a && !!b && baseDomain(a) === baseDomain(b)
/** shared sending platforms — a mail from them does not identify the supplier's own domain */
export const SHARED_DOMAINS = new Set(['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'walla.co.il', 'stripe.com', 'paypal.com', 'icount.co.il', 'greeninvoice.co.il', 'morning.co', 'invoice4u.co.il', 'paperless.co.il', 'paperless.tax', 'ezcount.co.il', 'rivhit.co.il', 'banani-hr.com'])
const INVOICE_WORDS_RE = /חשבונית|קבלה|חשבון עסקה|invoice|receipt|billing|tax ?invoice|payment confirmation|אישור תשלום/i
const BILLING_LOCAL_RE = /^(billing|invoices?|invoice|accounts?|accounting|finance|hashbonit|heshbonit|cheshbonot|receipts?|payments?|הנהלת)/i
const SUPPORT_LOCAL_RE = /^(support|service|help|care|customerservice|customer\.service|sherut|info|office|contact|hello)/i

export type MailboxMsg = { fromAddress: string; fromName?: string; replyTo?: string[]; subject: string; attachmentNames?: string[]; receivedAt: string; otherAddresses?: string[]; bodyPreview?: string }
export type Ranked = { address: string; source: ContactSource; detail: string; date: string | null; score: number }
/** Rank every usable address in the supplier's mails: invoice sender 90 > its Reply-To 80 > billing@ (same domain) 70 > support@ 55 >
 *  any other sender 40 (−10 when older than 12 months). A no-reply address is never a candidate (it only reveals the domain). */
export function rankContacts(msgs: MailboxMsg[], opts: { domains?: string[]; today?: string } = {}): Ranked[] {
  const best = new Map<string, Ranked>()
  const put = (address: string, source: ContactSource, detail: string, date: string | null, score: number) => {
    const a = address.trim().toLowerCase()
    if (!isEmail(a) || isNoReply(a) || domainOf(a) === 'banani-hr.com') return
    if (opts.domains?.length && !opts.domains.some((d) => sameSite(domainOf(a), d))) return
    const old = !!(opts.today && date && date < `${Number(opts.today.slice(0, 4)) - 1}${opts.today.slice(4, 10)}`)
    const s = score - (old ? 10 : 0)
    const cur = best.get(a)
    if (!cur || s > cur.score || (s === cur.score && (date ?? '') > (cur.date ?? ''))) best.set(a, { address: a, source, detail, date, score: s })
  }
  for (const m of msgs) {
    const date = m.receivedAt ? m.receivedAt.slice(0, 10) : null
    const invoiceMail = INVOICE_WORDS_RE.test(`${m.subject} ${(m.attachmentNames ?? []).join(' ')} ${(m.bodyPreview ?? '').slice(0, 300)}`)
    const from = (m.fromAddress ?? '').toLowerCase()
    const local = from.split('@')[0] ?? ''
    if (invoiceMail) put(from, 'mailbox', m.subject, date, 90)
    else if (BILLING_LOCAL_RE.test(local)) put(from, 'domain', m.subject, date, 70)
    else if (SUPPORT_LOCAL_RE.test(local)) put(from, 'domain', m.subject, date, 55)
    else put(from, 'mailbox', m.subject, date, 40)
    for (const r of m.replyTo ?? []) {
      if (!sameSite(domainOf(r), domainOf(from)) && !(opts.domains ?? []).some((d) => sameSite(domainOf(r), d))) continue
      put(r, 'reply_to', m.subject, date, invoiceMail ? 80 : 60)
    }
    for (const o of m.otherAddresses ?? []) {
      const l = o.split('@')[0] ?? ''
      if (!sameSite(domainOf(o), domainOf(from))) continue
      if (BILLING_LOCAL_RE.test(l)) put(o, 'domain', m.subject, date, 70)
      else if (SUPPORT_LOCAL_RE.test(l)) put(o, 'domain', m.subject, date, 55)
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score || (b.date ?? '').localeCompare(a.date ?? '') || a.address.localeCompare(b.address))
}
/** the supplier's own domain(s) seen in its mails (no-reply senders included — they reveal the domain); shared platforms excluded */
export function supplierDomains(msgs: Pick<MailboxMsg, 'fromAddress'>[]): string[] {
  const out = new Map<string, number>()
  for (const m of msgs) { const d = baseDomain(domainOf(m.fromAddress)); if (d && !SHARED_DOMAINS.has(d)) out.set(d, (out.get(d) ?? 0) + 1) }
  return [...out.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d)
}

// ── (3) the supplier's own site ──
/** the contact pages fetched (in order) for a domain — plain GET, https only */
export const sitePages = (domain: string) => [`https://${domain}/`, `https://www.${domain}/contact`, `https://www.${domain}/contact-us`, `https://www.${domain}/he/contact`, `https://${domain}/צור-קשר`]
/** e-mail addresses on the page that belong to the supplier's own domain, billing first */
export function siteContacts(html: string, domain: string): { address: string; score: number }[] {
  const text = (html ?? '').replace(/&#64;|&commat;|\[at\]|\(at\)/gi, '@').replace(/&#46;|\[dot\]|\(dot\)/gi, '.')
  const found = new Set<string>()
  for (const m of text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) found.add(m[0].toLowerCase().replace(/\.$/, ''))
  return [...found].filter((a) => sameSite(domainOf(a), domain) && !isNoReply(a))
    .map((a) => { const l = a.split('@')[0]; return { address: a, score: BILLING_LOCAL_RE.test(l) ? 65 : SUPPORT_LOCAL_RE.test(l) ? 50 : 35 } })
    .sort((a, b) => b.score - a.score || a.address.localeCompare(b.address))
}

/** the decision for one supplier from what was found (portal list first: no e-mail for a self-service supplier) */
export function chooseContact(o: { supplier_key: string; supplier_name: string; text: string; ranked: Ranked[]; web?: { address: string; score: number; url: string }[]; foreign: boolean }): SupplierContact {
  const portal = portalFor(o.text)
  if (portal) return { supplier_key: o.supplier_key, supplier_name: o.supplier_name, channel: 'portal', url: portal.url, steps: portal.steps, source: 'portal_list', source_detail: portal.name, confidence: 90, foreign_supplier: o.foreign }
  const r = o.ranked[0]
  if (r) return { supplier_key: o.supplier_key, supplier_name: o.supplier_name, channel: 'email', address: r.address, source: r.source, source_detail: r.detail.slice(0, 300), source_date: r.date, confidence: Math.min(100, r.score), foreign_supplier: o.foreign }
  const w = o.web?.[0]
  if (w) return { supplier_key: o.supplier_key, supplier_name: o.supplier_name, channel: 'email', address: w.address, source: 'web', source_detail: w.url, confidence: w.score, foreign_supplier: o.foreign }
  return { supplier_key: o.supplier_key, supplier_name: o.supplier_name, channel: 'none', source: 'manual', confidence: 0, foreign_supplier: o.foreign }
}
/** "נמצא במייל מ-dd/MM/yyyy" / "מהאתר: <url>" … */
export function contactSourceText(c: Pick<SupplierContact, 'source' | 'source_detail' | 'source_date'>): string {
  const d = c.source_date ? `${c.source_date.slice(8, 10)}/${c.source_date.slice(5, 7)}/${c.source_date.slice(0, 4)}` : null
  switch (c.source) {
    case 'mailbox': return d ? `נמצא במייל מ-${d}` : 'נמצא במייל'
    case 'reply_to': return d ? `כתובת "השב אל" במייל מ-${d}` : 'כתובת "השב אל" במייל'
    case 'domain': return d ? `כתובת של הספק במייל מ-${d}` : 'כתובת של הספק במייל'
    case 'web': return `מהאתר: ${c.source_detail ?? ''}`.trim()
    case 'portal_list': return 'ספק עם אזור אישי — מורידים משם'
    case 'paperless': return 'מכרטיס הספק בפייפרלס'
    default: return 'הוזן ידנית'
  }
}

// ── foreign supplier → English ──
const LATIN_ONLY = /^[^א-ת]*$/
export function isForeignSupplier(o: { name: string; currency?: string | null; address?: string | null }): boolean {
  if (o.currency && o.currency !== 'ILS') return true
  const d = o.address ? domainOf(o.address) : ''
  if (d.endsWith('.il')) return false
  return !!d && LATIN_ONLY.test(o.name ?? '') && !/בע"?מ/.test(o.name ?? '')
}

// ── B2: the e-mail (Hebrew / English; one per supplier, a small table when there are several charges) ──
export type RequestLine = { date: string; amount: number; payer: string; card4?: string | null; reference?: string | null; currency?: string | null; original_amount?: number | null }
export type RequestDraft = { supplier: string; lines: RequestLine[]; business: { name: string; taxId: string | null }; replyTo: string; lang: 'he' | 'en' }
const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
/** plain ₪ for subjects and bodies: ₪1,234.56 (no bidi marks, agorot shown only when present) */
export const shekel = (ag: number) => { const i = Math.floor(Math.abs(ag) / 100), f = Math.abs(ag) % 100; return `${ag < 0 ? '-' : ''}₪${i.toLocaleString('en-US')}${f ? `.${String(f).padStart(2, '0')}` : ''}` }
const total = (l: RequestLine[]) => l.reduce((s, x) => s + x.amount, 0)
const sorted = (l: RequestLine[]) => [...l].sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount)
/** Subject: בקשה לחשבונית מס — <supplier> — <date> — ₪<amount> (several charges: the date range and the total) */
export function requestSubject(d: Pick<RequestDraft, 'supplier' | 'lines' | 'lang'>): string {
  const l = sorted(d.lines)
  const when = l.length === 1 || l[0].date === l.at(-1)!.date ? dmy(l[0].date) : `${dmy(l[0].date)}–${dmy(l.at(-1)!.date)}`
  return d.lang === 'en' ? `Tax invoice request — ${d.supplier.trim()} — ${when} — ${shekel(total(l))}` : `בקשה לחשבונית מס — ${d.supplier.trim()} — ${when} — ${shekel(total(l))}`
}
const payerText = (x: RequestLine, en: boolean) => x.payer === 'bank' ? (en ? 'bank transfer' : 'העברה מהבנק') : (en ? `card ending ${x.card4 ?? ''}` : `כרטיס אשראי המסתיים ב-${x.card4 ?? ''}`).trim()
const amountText = (x: RequestLine) => x.currency && x.currency !== 'ILS' && x.original_amount ? `${shekel(x.amount)} (${(x.original_amount / 100).toFixed(2)} ${x.currency})` : shekel(x.amount)
const P = (s: string) => `<p style="margin:0 0 10px 0">${s}</p>`
const TH = 'style="padding:4px 8px;border-bottom:1px solid #ccc;background:#f4f4f5;font-weight:600"'
const TD = 'style="padding:4px 8px;border-bottom:1px solid #eee"'
/** The body: who we are, the charge(s), what we need, where to send it. Short, no emoji, Oren's voice. RTL for Hebrew. */
export function requestHtml(d: RequestDraft): string {
  const en = d.lang === 'en'
  const l = sorted(d.lines)
  const who = en
    ? `This is Oren from ${esc(d.business.name)}${d.business.taxId ? ` (Israeli VAT no. ${esc(d.business.taxId)})` : ''}.`
    : `אני אורן מ-${esc(d.business.name)}${d.business.taxId ? ` (עוסק מורשה ${esc(d.business.taxId)})` : ''}.`
  const one = l.length === 1 ? l[0] : null
  const charge = one
    ? (en ? `We were charged ${esc(amountText(one))} on ${esc(dmy(one.date))} (${esc(payerText(one, true))}${one.reference ? `, reference ${esc(one.reference)}` : ''}), and we are missing the tax invoice / receipt for it.`
      : `ב-${esc(dmy(one.date))} חויבנו ${esc(amountText(one))} (${esc(payerText(one, false))}${one.reference ? `, אסמכתא ${esc(one.reference)}` : ''}), וחסרה לנו חשבונית מס/קבלה על החיוב.`)
    : (en ? `We are missing tax invoices / receipts for these ${l.length} charges:` : `חסרות לנו חשבוניות מס/קבלה על ${l.length} החיובים האלה:`)
  const head = en ? ['Date', 'Amount', 'Paid by', 'Reference'] : ['תאריך', 'סכום', 'אמצעי תשלום', 'אסמכתא']
  const table = one ? '' : `<table dir="${en ? 'ltr' : 'rtl'}" style="border-collapse:collapse;margin:4px 0 14px 0;font-size:13px;text-align:${en ? 'left' : 'right'}"><thead><tr>${head.map((h) => `<th ${TH}>${h}</th>`).join('')}</tr></thead><tbody>` +
    l.map((x) => `<tr><td ${TD}>${esc(dmy(x.date))}</td><td ${TD} dir="ltr">${esc(amountText(x))}</td><td ${TD}>${esc(payerText(x, en))}</td><td ${TD}>${esc(x.reference ?? '—')}</td></tr>`).join('') +
    `</tbody><tfoot><tr><td ${TD}><b>${en ? 'Total' : 'סה"כ'}</b></td><td ${TD} dir="ltr"><b>${esc(shekel(total(l)))}</b></td><td ${TD}></td><td ${TD}></td></tr></tfoot></table>`
  const ask = en ? `Could you please send ${one ? 'it' : 'them'} to ${esc(d.replyTo)}?` : `אשמח אם תשלחו ${one ? 'אותה' : 'אותן'} למייל ${esc(d.replyTo)}.`
  const sign = en ? `Thanks,<br>Oren Banani<br>${esc(d.business.name)}` : `תודה,<br>אורן בנני<br>${esc(d.business.name)}`
  const inner = P(en ? 'Hello,' : 'שלום,') + P(who) + P(charge) + table + P(ask) + P(sign)
  return en
    ? `<div dir="ltr" style="direction:ltr;text-align:left;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${inner}</div>`
    : `<div dir="rtl" style="direction:rtl;text-align:right;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${inner}</div>`
}
// ── the mailbox query (24 months back) + which of the returned mails really come from the supplier ──
/** KQL: any supplier word OR a known sender domain, received in the last 24 months */
export function contactKql(t: { names: string[]; domains: string[] }, today: string): string | null {
  const parts = [...t.names.map((n) => `"${n.replace(/"/g, '')}"`), ...t.domains.map((d) => `from:${d}`)]
  if (!parts.length) return null
  const since = `${Number(today.slice(0, 4)) - 2}${today.slice(4, 10)}`
  return `(${parts.join(' OR ')}) AND received>=${since}`
}
/** a mail is FROM the supplier when its sender domain is a known domain of it, or the sender name / address carries the supplier's
 *  FIRST name word (its identifying word, ≥ 3 letters) — any other word is too generic: "ביטוח" in "הראל-ביטוח בריאות" matched a
 *  Migdal mail on the first real run (19/12/2026). Oren's own mails are never the supplier. */
export function senderMatches(m: Pick<MailboxMsg, 'fromAddress' | 'fromName'>, t: { names: string[]; domains: string[] }): boolean {
  const from = (m.fromAddress ?? '').toLowerCase()
  const d = domainOf(from)
  if (!d || d === 'banani-hr.com') return false
  if (t.domains.some((x) => sameSite(d, x))) return true
  const hay = `${(m.fromName ?? '').toLowerCase()} ${from.replace(/[@._-]/g, ' ')}`
  const primary = (t.names[0] ?? '').toLowerCase()
  return primary.length >= 3 && hay.includes(primary)
}

/** the QA subject prefix — accepted by the server only when the single recipient is Oren himself */
export const TEST_PREFIX = '[TEST-R82] '
