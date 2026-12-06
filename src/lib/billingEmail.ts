// Repair 46 — the e-mail Oren sends to the client with the issued חשבון עסקה + דוח חיוב.
// Pure (no supabase, no DOM, no Deno): the SAME rules run in the browser dialog and in the send-billing-email
// edge function (copied by `npm run sync:edge`). The texts below are FIXED by Oren (2026-12-05): no emoji, no added services.

export const OREN_EMAIL = 'oren@banani-hr.com'
/** The only subject prefix the server accepts, and only when the e-mail goes to Oren himself (QA sends). */
export const TEST_SUBJECT_PREFIX = '[TEST-R46] '
export const UPSELL_WINDOW_DAYS = 60
export const MAX_RECIPIENTS = 10
export const MAX_BODY_CHARS = 6000
export const MAX_REPORT_PDF_BYTES = 2 * 1024 * 1024

export type UpsellKey = 'jobs' | 'training'
export const UPSELL_TEXTS: Record<UpsellKey, string> = {
  jobs: 'אם יש עוד משרות שאתם מתכננים לפתוח בתקופה הקרובה, אשמח לשמוע כבר עכשיו. ככל שמתחילים מוקדם יותר, התהליך מדויק יותר.',
  training:
    'מעבר לגיוס, אני מעביר הדרכות למנהלים ולצוותים שמגייסים בעצמם: איך בונים תהליך ראיון מובנה, איך שואלים את השאלות שבאמת מבחינות בין מועמדים, ואיך מקבלים החלטת גיוס על בסיס שיטה ולא על בסיס תחושת בטן. כל הדרכה נבנית לפי התפקידים והאתגרים אצלכם. אם זה רלוונטי, אשמח לשלוח פרטים.',
}
export const UPSELL_LABEL: Record<UpsellKey, string> = { jobs: 'משרות נוספות', training: 'הדרכות' }

export const emailSubject = (invoiceNumber: string) => `BANANI HR | חשבון עסקה ${invoiceNumber}`
export const invoiceAttachmentName = (n: string) => `חשבון עסקה ${n} - BANANI HR.pdf`
export const reportAttachmentName = (n: string) => `דוח חיוב - ${n}.pdf`

// ── recipients ──────────────────────────────────────────────────────────────
const EMAIL_RE = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\]{2,}$/
export const isValidEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s)

/** Split on , ; and whitespace, trim, drop empties, de-duplicate case-insensitively (first spelling wins). */
export function splitEmails(raw: string | null | undefined): string[] {
  if (!raw) return []
  return dedupeEmails(raw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean))
}
export function dedupeEmails(list: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const e of list) {
    const k = e.trim().toLowerCase()
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(e.trim())
  }
  return out
}

// ── which text ──────────────────────────────────────────────────────────────
export type BodyVariant = 'A' | 'B' | 'C'
type Numish = number | string | null | undefined

/**
 * A = the advance (מקדמה / first event before work starts). B = the first non-advance split, or a single 100% split.
 * C = the LAST split when the deal has two or more non-advance splits. (A middle split of a 3+ split deal reads as B.)
 * Uses the same structural test as chargeTypeOf — advance_applied > 0 — never the description text.
 */
export function chooseVariant(
  ev: { id?: string; event_index: number; advance_applied?: Numish },
  siblings: { id?: string; event_index: number; advance_applied?: Numish; status?: string }[],
): BodyVariant {
  if (Number(ev.advance_applied) > 0) return 'A'
  const splits = siblings.filter((s) => s.status !== 'cancelled' && !(Number(s.advance_applied) > 0))
  if (splits.length >= 2) {
    const last = splits.reduce((m, s) => (s.event_index > m.event_index ? s : m), splits[0])
    if (last.event_index === ev.event_index) return 'C'
  }
  return 'B'
}

/** First name of clients.contact_name, or '' when none. */
export function firstName(contact: string | null | undefined): string {
  return (contact ?? '').trim().split(/\s+/)[0] ?? ''
}

export const SIGNATURE = 'תודה,\nאורן בנני\nBANANI HR | 052-2331135 | oren@banani-hr.com'

export function buildBody(p: {
  variant: BodyVariant
  contact: string | null | undefined
  invoiceNumber: string
  positionName: string
  candidateName: string
  upsell: UpsellKey | null
}): string {
  const name = firstName(p.contact)
  const greeting = name ? `היי ${name},` : 'שלום,'
  const candidate = p.candidateName.trim() || 'המועמד'
  let intro: string
  let middle: string
  if (p.variant === 'C') {
    intro = `מצורפים חשבון עסקה מספר ${p.invoiceNumber} ודוח חיוב מפורט עבור החלק האחרון של תהליך הגיוס.`
    middle = `אשמח לשמוע איך הולך עם ${candidate} ואיך משתלבים בצוות.`
  } else {
    intro = `מצורפים חשבון עסקה מספר ${p.invoiceNumber} ודוח חיוב מפורט עבור תהליך הגיוס למשרת ${p.positionName.trim()}.`
    middle = p.variant === 'A' ? 'התחלנו לעבוד, ואעדכן אותך בהתקדמות.' : `איך הולך עם ${candidate}? אשמח לשמוע איך עוברת הקליטה לתפקיד.`
  }
  const lines = [greeting, '', intro, '', middle, '']
  if (p.upsell) lines.push(UPSELL_TEXTS[p.upsell], '')
  lines.push('אם יש שאלה לגבי החיוב, אפשר לחזור אליי ישירות.', '', SIGNATURE)
  return lines.join('\n')
}

/**
 * "הוסף הצעה": checked by default ONLY when no e-mail with an upsell went to this client in the last 60 days;
 * the default option is the one NOT used in the last upsell (jobs when there never was one).
 */
export function defaultUpsell(last: { key: UpsellKey; sentAt: string } | null, nowMs: number): { checked: boolean; key: UpsellKey } {
  if (!last) return { checked: true, key: 'jobs' }
  const t = Date.parse(last.sentAt)
  const recent = Number.isFinite(t) && nowMs - t < UPSELL_WINDOW_DAYS * 86400000
  return { checked: !recent, key: last.key === 'jobs' ? 'training' : 'jobs' }
}

// ── plain text → simple RTL HTML ────────────────────────────────────────────
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export function bodyToHtml(text: string): string {
  const paras = text.replace(/\r\n/g, '\n').trim().split(/\n{2,}/)
  const html = paras.map((p) => `<p style="margin:0 0 12px 0">${esc(p).replace(/\n/g, '<br>')}</p>`).join('')
  return `<div dir="rtl" style="direction:rtl;text-align:right;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${html}</div>`
}
