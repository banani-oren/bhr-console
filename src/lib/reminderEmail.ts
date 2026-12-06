// Repair 50 — payment reminders to late clients: the ONE rule set for the browser dialog, the drill/row buttons and the
// send-payment-reminder edge function (copied by `npm run sync:edge`). Pure: no supabase, no DOM, no Deno.
// Texts are FIXED by Oren (2026-12-06): no emoji, never "מקדמה", no warranty mention, no upsell.
import { addBusinessDays } from '@/lib/ilCalendar'
import { isOverduePayment } from '@/lib/billingEvents'
import { SIGNATURE } from '@/lib/billingEmail'
import { toAgorot } from '@/lib/finance'

/** A reminder may go out once this many Israeli working days have passed since the due date (Oren, 2026-12-06). */
export const REMINDER_GRACE_BUSINESS_DAYS = 3
/** Hard cap on invoices in one reminder (server re-checks). */
export const MAX_REMINDER_EVENTS = 25
/** Total size of the attached PDFs — the limit send-billing-email uses for its report PDF. */
export const MAX_REMINDER_ATTACHMENT_BYTES = 2 * 1024 * 1024
export const REMINDER_DOUBLE_CLICK_MS = 30000

export type ReminderLevel = 1 | 2

type Numish = number | string | null | undefined
export type ReminderEventLike = {
  status: string
  invoice_number: string | null
  invoice_date: string | null
  due_date: string | null
  payment_date?: string | null
  receipt_number?: string | null
}

/** First Jerusalem date a reminder may be sent for an invoice due on `dueDate` = dueDate + 3 working days (ilCalendar). */
export const reminderEligibleFrom = (dueDate: string): string => addBusinessDays(dueDate.slice(0, 10), REMINDER_GRACE_BUSINESS_DAYS)

const nonEmpty = (v: unknown) => v != null && String(v).trim() !== ''

/**
 * Eligible = what the dashboard counts as באיחור (isOverduePayment: billed, invoiced, due_date < today — unchanged) AND has an
 * invoice number, is unpaid (no payment date / receipt), is not cancelled, AND today ≥ addBusinessDays(due_date, 3).
 */
export function isReminderEligible(e: ReminderEventLike, today: string): boolean {
  if (!isOverduePayment({ status: e.status as never, invoice_date: e.invoice_date, due_date: e.due_date }, today)) return false
  if (!nonEmpty(e.invoice_number)) return false
  if (nonEmpty(e.payment_date) || nonEmpty(e.receipt_number)) return false
  return today >= reminderEligibleFrom(e.due_date as string)
}

/** For a late invoice that is NOT yet eligible: the date from which it will be. Otherwise null. */
export function reminderPossibleFrom(e: ReminderEventLike, today: string): string | null {
  if (!isOverduePayment({ status: e.status as never, invoice_date: e.invoice_date, due_date: e.due_date }, today)) return null
  if (!nonEmpty(e.invoice_number) || nonEmpty(e.payment_date) || nonEmpty(e.receipt_number)) return null
  const from = reminderEligibleFrom(e.due_date as string)
  return today >= from ? null : from
}

/** Level 2 as soon as at least one included invoice already had a reminder; level 1 otherwise. */
export const defaultReminderLevel = (countsOfIncluded: number[]): ReminderLevel => (countsOfIncluded.some((n) => n > 0) ? 2 : 1)

// ── formatting ──────────────────────────────────────────────────────────────
export const dmyIso = (iso: string | null | undefined): string =>
  iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—'

/** "₪3,000" / "₪3,000.50" — integer agorot in, no float arithmetic on money. */
export function shekels(agorot: number): string {
  const whole = Math.trunc(Math.abs(agorot) / 100)
  const frac = Math.abs(agorot) % 100
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${agorot < 0 ? '-' : ''}₪${grouped}${frac ? '.' + String(frac).padStart(2, '0') : ''}`
}

/**
 * The amount exactly as it appears on the חשבון עסקה the client received. The console stores the amount BEFORE VAT
 * (it is what Paperless gets as dPrice, with VAT added on top) and stores no document total, so the text says
 * "₪X + מע"מ" — never a VAT-inclusive figure the console does not hold.
 */
export const reminderAmountText = (amount: Numish): string => `${shekels(toAgorot(amount))} + מע"מ`

// ── what goes in one reminder ───────────────────────────────────────────────
export type ReminderInvoice = {
  id: string
  invoice_number: string
  invoice_date: string | null
  due_date: string | null
  amount: Numish
  /** a stored Paperless PDF exists (paperless_pdf_path) */
  hasPdf: boolean
}

/** Oldest due date first, then invoice number — the order of the subject, the lines and the attachments. */
export const orderInvoices = <T extends { due_date: string | null; invoice_number: string }>(list: T[]): T[] =>
  [...list].sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? '') || a.invoice_number.localeCompare(b.invoice_number, 'en', { numeric: true }))

export const reminderSubject = (numbers: string[]): string =>
  numbers.length === 1 ? `BANANI HR | תזכורת: חשבון עסקה ${numbers[0]}` : `BANANI HR | תזכורת: חשבונות עסקה ${numbers.join(', ')}`
export const reminderAttachmentName = (n: string) => `חשבון עסקה ${n} - BANANI HR.pdf`
export const noPdfNote = (n: string) => `לחשבון ${n} אין קובץ שמור — יישלח ללא צירוף`

const invoiceLine = (i: ReminderInvoice) =>
  `חשבון עסקה ${i.invoice_number} מתאריך ${dmyIso(i.invoice_date)} · ${reminderAmountText(i.amount)} · מועד תשלום ${dmyIso(i.due_date)}`

/** "החשבון 1 מצורף" / "החשבונות 1, 2 מצורפים" — the all-attached case uses the fixed Oren text, see below. */
function attachSentence(invoices: ReminderInvoice[], level: ReminderLevel): string | null {
  const withPdf = invoices.filter((i) => i.hasPdf)
  if (withPdf.length === 0) return null
  const all = withPdf.length === invoices.length
  const tail = level === 1 ? ' לנוחיותכם.' : '.'
  if (invoices.length === 1) return `החשבון מצורף שוב${tail}`
  if (all) return `החשבונות מצורפים שוב${tail}`
  const nums = withPdf.map((i) => i.invoice_number).join(', ')
  return withPdf.length === 1 ? `החשבון ${nums} מצורף שוב${tail}` : `החשבונות ${nums} מצורפים שוב${tail}`
}

/** The e-mail body. `invoices` must already be ordered (orderInvoices) and non-empty. */
export function buildReminderBody(level: ReminderLevel, invoicesIn: ReminderInvoice[]): string {
  const invoices = orderInvoices(invoicesIn)
  const one = invoices.length === 1
  const first = invoices[0]
  const attach = attachSentence(invoices, level)
  const lines: string[] = ['שלום,', '']
  if (level === 1) {
    if (one) {
      lines.push(`רציתי לוודא שחשבון עסקה ${first.invoice_number} מתאריך ${dmyIso(first.invoice_date)}, על סך ${reminderAmountText(first.amount)}, הגיע אליכם. לפי תנאי התשלום, מועד התשלום היה ${dmyIso(first.due_date)}.`)
    } else {
      lines.push('רציתי לוודא שחשבונות העסקה הבאים הגיעו אליכם, ומועד התשלום שלהם כבר עבר:', '', ...invoices.map(invoiceLine))
    }
    lines.push('', [attach, 'אם התשלום כבר יצא, אשמח לעדכון.'].filter(Boolean).join(' '))
  } else {
    if (one) {
      lines.push(`חשבון עסקה ${first.invoice_number} על סך ${reminderAmountText(first.amount)} היה אמור להיות משולם ב-${dmyIso(first.due_date)}, ועד היום התשלום לא התקבל.`)
    } else {
      lines.push('החשבונות הבאים היו אמורים להיות משולמים, ועד היום התשלום לא התקבל:', '', ...invoices.map(invoiceLine))
    }
    lines.push('', 'אשמח לדעת מתי התשלום צפוי לצאת. אם משהו מעכב אותו, שאלה על החשבון או פרט שחסר אצלכם, אני זמין לסגור את זה מהר.')
    if (attach) lines.push('', attach)
  }
  lines.push('', SIGNATURE)
  return lines.join('\n')
}
