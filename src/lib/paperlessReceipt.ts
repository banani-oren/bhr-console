// Repair 56 — חשבונית מס/קבלה (Paperless iType 2, InvoiceReceipt) after a payment arrived.
// Everything that must be IDENTICAL in the browser (dialog + row action) and in the paperless-receipt edge function
// (copied by `npm run sync:edge`): eligibility, the payment lines and their validation, the request payload, paths.
// Pure: no supabase, no DOM, no Deno. Facts about the API: DOCS/PAPERLESS-API.md.
//
// Content rule (Oren 2026-12-08): the SAME client card and the SAME item line as the חשבון עסקה of that event
// (paperlessBill.buildItemLine), the item price = the event amount before VAT; the payment lines carry the amount
// actually received INCLUDING VAT (Paperless derives the VAT itself). Notify flags 1/1 (= do NOT notify), no sCurrency,
// never sBasedOnDocID (the swagger documents it only for cancelling a previous document — it would ignore items/payments).
import { fromAgorot, isGiyus, toAgorot } from '@/lib/finance'
import { DASH, buildItemLine, isStaleIssuing, vatAgorot, type PaperlessIssueStatus } from '@/lib/paperlessBill'

type Numish = number | string | null | undefined

// ── payment methods (Paperless apiInvoicesPayment.iType) ─────────────────────
export type PaymentMethod = 1 | 2 | 3 | 4 | 5 | 8 | 9
export const WITHHOLDING_TYPE = 6
export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 2, label: 'העברה בנקאית' },
  { value: 1, label: "צ'ק" },
  { value: 3, label: 'אשראי' },
  { value: 4, label: 'מזומן' },
  { value: 5, label: 'אפליקציה' },
  { value: 9, label: 'מס"ב' },
  { value: 8, label: 'אחר' },
]
export const DEFAULT_METHOD: PaymentMethod = 2
export const CREDIT_TYPES: { value: number; label: string }[] = [
  { value: 1, label: 'ויזה' }, { value: 2, label: 'ישראכרט' }, { value: 4, label: 'מאסטרקארד' },
  { value: 5, label: 'אמריקן אקספרס' }, { value: 3, label: 'דיינרס' }, { value: 0, label: 'אחר' },
]
export const APP_TYPES: { value: number; label: string }[] = [
  { value: 1, label: 'ביט' }, { value: 2, label: 'פייבוקס' }, { value: 3, label: 'Google Pay' },
  { value: 4, label: 'Apple Pay' }, { value: 5, label: 'PayPal' }, { value: 0, label: 'אחר' },
]
export const methodLabel = (m: number) => (m === WITHHOLDING_TYPE ? 'ניכוי במקור' : PAYMENT_METHODS.find((x) => x.value === m)?.label ?? 'אחר')

/** The main payment line (+ its method-specific fields). Amounts are agorot, VAT included. */
export type MainPayment = {
  method: PaymentMethod
  amount_agorot: number
  check_number?: string
  bank?: string
  branch?: string
  account?: string
  credit_type?: number
  card_suffix?: string
  app_type?: number
}
export type PaymentLines = { main: MainPayment; withholding_agorot: number | null }

/** Document total = amount before VAT + 18% VAT (agorot-exact, the Repair 45 rule). */
export const totalWithVatAgorot = (beforeVatAgorot: number) => beforeVatAgorot + vatAgorot(beforeVatAgorot)

/** Prefill: the whole amount × 1.18 by bank transfer, no withholding. */
export const defaultPaymentLines = (beforeVatAgorot: number): PaymentLines => ({
  main: { method: DEFAULT_METHOD, amount_agorot: totalWithVatAgorot(beforeVatAgorot) },
  withholding_agorot: null,
})

const digits = (s: unknown) => String(s ?? '').trim()
const isDigits = (s: string, min: number, max: number) => new RegExp(`^\\d{${min},${max}}$`).test(s)
const ILS = (agorot: number) => '₪' + fromAgorot(agorot).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Validates the payment lines against the document total. Returns a Hebrew error or null. ONE function for the dialog
 * (live, before the button) and for the server (re-check — the client payload is never trusted).
 */
export function validatePaymentLines(p: PaymentLines | null | undefined, beforeVatAgorot: number): string | null {
  if (!p || typeof p !== 'object' || !p.main || typeof p.main !== 'object') return 'חסרים פרטי התשלום'
  const m = p.main
  if (!PAYMENT_METHODS.some((x) => x.value === m.method)) return 'אמצעי תשלום לא תקין'
  if (!Number.isInteger(m.amount_agorot) || m.amount_agorot <= 0) return 'סכום התשלום חייב להיות גדול מאפס'
  const w = p.withholding_agorot
  if (w != null && (!Number.isInteger(w) || w <= 0)) return 'סכום הניכוי במקור חייב להיות גדול מאפס'
  const total = totalWithVatAgorot(beforeVatAgorot)
  const sum = m.amount_agorot + (w ?? 0)
  if (sum !== total) return `סכום שורות התשלום (${ILS(sum)}) שונה מסך המסמך כולל מע"מ (${ILS(total)})`
  if (m.method === 1) {
    if (!isDigits(digits(m.check_number), 1, 12)) return "יש להזין מספר צ'ק (ספרות בלבד)"
    if (!isDigits(digits(m.bank), 1, 3)) return 'יש להזין מספר בנק (ספרות בלבד)'
    if (!isDigits(digits(m.branch), 1, 4)) return 'יש להזין מספר סניף (ספרות בלבד)'
    if (!isDigits(digits(m.account), 1, 12)) return 'יש להזין מספר חשבון (ספרות בלבד)'
  }
  if (m.method === 3) {
    if (!CREDIT_TYPES.some((x) => x.value === m.credit_type)) return 'יש לבחור סוג כרטיס'
    if (!isDigits(digits(m.card_suffix), 4, 4)) return 'יש להזין 4 ספרות אחרונות של הכרטיס'
  }
  if (m.method === 5 && !APP_TYPES.some((x) => x.value === m.app_type)) return 'יש לבחור את סוג האפליקציה'
  return null
}

/** Paperless `payments` array for validated lines. dtDue = the payment date Oren entered (Asia/Jerusalem calendar date). */
export function buildPaymentsPayload(p: PaymentLines, paymentDate: string) {
  const dtDue = `${paymentDate}T00:00:00`
  const m = p.main
  const main: Record<string, unknown> = { iType: m.method, dAmount: fromAgorot(m.amount_agorot), dtDue }
  if (m.method === 1) Object.assign(main, { sCheck: digits(m.check_number), sBank: digits(m.bank), sBranch: digits(m.branch), sAccount: digits(m.account) })
  if (m.method === 3) Object.assign(main, { iCreditType: m.credit_type, sCardSuffix: digits(m.card_suffix) })
  if (m.method === 5) Object.assign(main, { iApp: m.app_type })
  const out = [main]
  if (p.withholding_agorot != null) out.push({ iType: WITHHOLDING_TYPE, dAmount: fromAgorot(p.withholding_agorot), dtDue })
  return out
}

/** Only the fields of the chosen method survive (what is stored and sent). */
export function normalizePaymentLines(p: PaymentLines): PaymentLines {
  const m = p.main
  const main: MainPayment = { method: m.method, amount_agorot: m.amount_agorot }
  if (m.method === 1) Object.assign(main, { check_number: digits(m.check_number), bank: digits(m.bank), branch: digits(m.branch), account: digits(m.account) })
  if (m.method === 3) Object.assign(main, { credit_type: m.credit_type, card_suffix: digits(m.card_suffix) })
  if (m.method === 5) Object.assign(main, { app_type: m.app_type })
  return { main, withholding_agorot: p.withholding_agorot ?? null }
}

/** The request body of PUT /api/invoices/create for a חשבונית מס/קבלה. ⚠ notify 1 = DON'T notify; no sCurrency; no sBasedOnDocID. */
export function buildReceiptPayload(p: {
  preview: boolean; eventId: string; paperlessClientId: string; itemLine: string; amountAgorot: number; lines: PaymentLines; paymentDate: string
}) {
  return {
    type: {
      iType: 2,
      bIsPreview: p.preview,
      sUniqueID: p.preview ? `BHR-RC-${p.eventId}-PREVIEW` : `BHR-RC-${p.eventId}`,
      iNotifyClientByEmail: 1,
      iNotifyClientBySMS: 1,
    },
    client: { sPaperlessID: p.paperlessClientId },
    items: [{ sProductName: p.itemLine, dCount: 1, dPrice: fromAgorot(p.amountAgorot), bVAT0: false }],
    payments: buildPaymentsPayload(p.lines, p.paymentDate),
  }
}

// ── eligibility ───────────────────────────────────────────────────────────────
export type ReceiptEligibilityInput = {
  isAdmin: boolean
  event: {
    status: string
    invoice_number: string | null
    receipt_number: string | null
    payment_date: string | null
    amount: Numish
    paperless_receipt_status?: PaperlessIssueStatus | null
    paperless_receipt_started_at?: string | null
  }
  deal: { service_type?: string | null; needs_approval?: boolean | null; approved_at?: string | null; custom_fields?: Record<string, unknown> | null }
  serviceName?: string | null
  clientPaperlessId: string | null | undefined
  chargeType: string
  /** Today in Asia/Jerusalem (YYYY-MM-DD) — a payment date after it is refused. */
  today: string
  nowMs?: number
}
export type ReceiptEligibility =
  | { ok: true; itemLine: string; amountAgorot: number; totalAgorot: number }
  | { ok: false; code: string; reason: string }

const nonEmpty = (v: unknown): string | null => {
  if (v == null) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

export function receiptEligibility(i: ReceiptEligibilityInput): ReceiptEligibility {
  const no = (code: string, reason: string): ReceiptEligibility => ({ ok: false, code, reason })
  if (!i.isAdmin) return no('not_admin', 'הפקה בפייפרלס זמינה למנהל המערכת בלבד')
  if (i.event.status === 'cancelled') return no('cancelled', 'אירוע החיוב מבוטל')
  if (!nonEmpty(i.event.invoice_number)) return no('no_invoice', 'יש להפיק חשבון עסקה תחילה')
  if (nonEmpty(i.event.receipt_number)) return no('has_receipt', 'כבר קיים מספר חשבונית מס קבלה באירוע זה')
  const st = i.event.paperless_receipt_status ?? null
  if (st === 'issuing') {
    return isStaleIssuing(st, i.event.paperless_receipt_started_at, i.nowMs)
      ? no('stale_issuing', 'ההפקה נתקעה — יש לבדוק בפייפרלס אם המסמך הופק')
      : no('issuing', 'הפקה בפייפרלס מתבצעת כרגע')
  }
  if (st === 'unknown') return no('unknown', 'תוצאת ההפקה אינה ודאית — יש לבדוק בפייפרלס לפני כל פעולה')
  if (st === 'issued') return no('issued', 'חשבונית המס/קבלה כבר הופקה בפייפרלס')
  if (!isGiyus({ service_type: i.deal.service_type }, i.serviceName)) return no('not_giyus', 'הפקה בפייפרלס זמינה בשלב זה לעסקאות גיוס בלבד')
  if (i.deal.needs_approval && !i.deal.approved_at) return no('unapproved', 'העסקה ממתינה לאישור — לא ניתן להפיק מסמכים')
  const pd = nonEmpty(i.event.payment_date)
  if (!pd || !/^\d{4}-\d{2}-\d{2}$/.test(pd)) return no('no_payment_date', 'יש להזין תאריך תשלום תחילה')
  if (pd > i.today) return no('future_payment_date', 'תאריך התשלום עתידי — לא ניתן להפיק חשבונית מס/קבלה')
  if (!nonEmpty(i.clientPaperlessId)) return no('unlinked', 'יש לקשר את הלקוח לפייפרלס (עמוד הלקוחות)')
  const cf = i.deal.custom_fields ?? {}
  const positionNumber = nonEmpty(cf.position_number)
  const candidateNumber = nonEmpty(cf.candidate_number)
  if (!positionNumber && !candidateNumber) return no('missing_numbers', 'חסר מספר משרה ומספר מועמד בעסקה')
  if (!positionNumber) return no('missing_numbers', 'חסר מספר משרה בעסקה')
  if (!candidateNumber) return no('missing_numbers', 'חסר מספר מועמד בעסקה')
  const amountAgorot = toAgorot(i.event.amount)
  if (!(amountAgorot > 0)) return no('bad_amount', 'סכום החיוב חייב להיות גדול מאפס')
  if (i.chargeType === DASH) return no('bad_charge_type', 'לא ניתן לקבוע את סוג החיוב (מקדמה / אחוז)')
  return { ok: true, itemLine: buildItemLine(positionNumber, candidateNumber, i.chargeType), amountAgorot, totalAgorot: totalWithVatAgorot(amountAgorot) }
}

/** "ממתין להפקת חשבונית מס/קבלה": money arrived (payment date) on an invoiced row that has no receipt yet. */
export const awaitsReceipt = (e: { status: string; invoice_number: string | null; receipt_number: string | null; payment_date: string | null }) =>
  e.status !== 'cancelled' && !!nonEmpty(e.invoice_number) && !nonEmpty(e.receipt_number) && !!nonEmpty(e.payment_date)

/** Amber marker in דוחות חיוב: a receipt issued from the console whose חשבון עסקה Oren has not marked closed in Paperless. */
export const billNotClosed = (e: { paperless_receipt_status?: string | null; paperless_bill_closed_manually_at?: string | null }) =>
  e.paperless_receipt_status === 'issued' && !e.paperless_bill_closed_manually_at

// ── files / links ─────────────────────────────────────────────────────────────
/** Storage path of the stored receipt PDF (same private bucket as the bills): `receipts/<client id>/<receipt number>.pdf`. */
export const receiptPdfPath = (clientId: string, receiptNumber: string) => `receipts/${clientId}/${receiptNumber}.pdf`

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
/** Download name: `חשבונית מס-קבלה <N> - <client>.pdf`. */
export const receiptDownloadName = (n: string, clientName: string) => `חשבונית מס-קבלה ${n} - ${safeName(clientName)}.pdf`

/**
 * The bill in the Paperless web app. The SPA opens a document at `/admin/document;sDocumentID=<id>` (its own
 * gotoDocument() route, read from the app bundle on 2026-12-08 — opening it needs Oren's Paperless login, UNVERIFIED by
 * a real click). Without a document id (a bill typed by hand) → the documents list; the UI shows the number to search.
 */
export const PAPERLESS_APP = 'https://www.paperless.tax'
export function paperlessBillLink(documentId: string | null | undefined): { url: string; deep: boolean } {
  const id = nonEmpty(documentId)
  // Repair 60: the document page was verified in the Paperless UI by Cowork (2026-12-09) — same pattern as paperlessDocumentUrl.
  return id ? { url: `${PAPERLESS_APP}/admin/document;sDocumentID=${encodeURIComponent(id)}`, deep: true } : { url: `${PAPERLESS_APP}/admin/documents`, deep: false }
}
