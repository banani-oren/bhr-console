// Repair 45 — Paperless Phase 3: everything about a חשבון עסקה that must be IDENTICAL in the browser
// (dialog + row action) and in the paperless-invoice edge function (copied by `npm run sync:edge`):
// the charge type, the one item line, the eligibility rules (D2), the request payload (D3) and VAT.
// Pure: no supabase, no DOM, no Deno. Facts about the API: DOCS/PAPERLESS-API.md.
import { fromAgorot, isGiyus, toAgorot } from '@/lib/finance'

export type PaperlessIssueStatus = 'issuing' | 'issued' | 'failed' | 'unknown'

/** An 'issuing' claim older than this is treated like 'unknown' (the function always finishes in < 1 minute). */
export const ISSUE_STALE_MS = 5 * 60 * 1000

export const DASH = '—'
export const VAT_PERCENT = 18

type Numish = number | string | null | undefined

/**
 * סוג החיוב from structured data only (never the description text) — Repair 44, moved here in Repair 45 so the
 * billing report AND the Paperless item line share ONE derivation:
 *  - advance_applied > 0            → "מקדמה"
 *  - otherwise the event's share of the deal's non-advance events (generated as percentages of the
 *    remaining commission, so amount / Σ amounts = the split percent): "30%" / "70%" / "100%".
 */
export function chargeTypeOf(
  ev: { amount: Numish; advance_applied?: Numish },
  siblings: { amount: Numish; advance_applied?: Numish }[],
): string {
  if (Number(ev.advance_applied) > 0) return 'מקדמה'
  const splits = siblings.filter((s) => !(Number(s.advance_applied) > 0))
  const sumAgorot = splits.reduce((a, s) => a + toAgorot(s.amount), 0)
  if (sumAgorot <= 0) return DASH
  const pct = Math.round((toAgorot(ev.amount) / sumAgorot) * 100)
  return `${pct}%`
}

const nonEmpty = (v: unknown): string | null => {
  if (v == null) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

/** סוג החיוב of an advance event (chargeTypeOf). */
export const ADVANCE_CHARGE = 'מקדמה'

/**
 * D3: "גיוס · משרה <position_number> · מועמד <candidate_number> · <type>" — numbers only, never names.
 * Repair 74 (Oren 2026-12-13): an ADVANCE is billed when work on the position starts — there is no candidate yet, by
 * definition — so an advance without a candidate number is "גיוס · משרה <position_number> · מקדמה". A candidate is
 * never invented.
 */
export function buildItemLine(positionNumber: string, candidateNumber: string | null, chargeType: string): string {
  return candidateNumber
    ? `גיוס · משרה ${positionNumber} · מועמד ${candidateNumber} · ${chargeType}`
    : `גיוס · משרה ${positionNumber} · ${chargeType}`
}

/** Repair 74: the item line the deal's numbers allow ('' when a required number is missing) — for UI previews. */
export function dealItemLine(cf: Record<string, unknown> | null | undefined, chargeType: string): string {
  const posNo = String(cf?.position_number ?? '').trim()
  const candNo = String(cf?.candidate_number ?? '').trim()
  if (!posNo) return ''
  if (!candNo && chargeType !== ADVANCE_CHARGE) return ''
  return buildItemLine(posNo, candNo || null, chargeType)
}

/**
 * Repair 74 — THE numbers rule of both eligibilities (חשבון עסקה + חשבונית מס/קבלה): a position number always; a
 * candidate number unless the event is an advance (מקדמה). Returns the Hebrew reason when blocked.
 */
export function missingNumbersReason(cf: Record<string, unknown> | null | undefined, chargeType: string): string | null {
  const pos = nonEmpty(cf?.position_number)
  const cand = nonEmpty(cf?.candidate_number)
  if (chargeType === ADVANCE_CHARGE) return pos ? null : 'חסר מספר משרה בעסקה'
  if (!pos && !cand) return 'חסר מספר משרה ומספר מועמד בעסקה'
  if (!pos) return 'חסר מספר משרה בעסקה'
  if (!cand) return 'חסר מספר מועמד בעסקה'
  return null
}

/** VAT in agorot (integer math, one rounding point). */
export const vatAgorot = (beforeVatAgorot: number) => Math.round((beforeVatAgorot * VAT_PERCENT) / 100)

export type EligibilityInput = {
  isAdmin: boolean
  event: {
    status: string
    invoice_number: string | null
    amount: Numish
    paperless_issue_status?: PaperlessIssueStatus | null
    paperless_issue_started_at?: string | null
  }
  deal: {
    service_type?: string | null
    needs_approval?: boolean | null
    approved_at?: string | null
    custom_fields?: Record<string, unknown> | null
  }
  /** The RESOLVED service type name (service_type_id → name) when known. */
  serviceName?: string | null
  clientPaperlessId: string | null | undefined
  chargeType: string
  nowMs?: number
}

export type Eligibility =
  | { ok: true; positionNumber: string; candidateNumber: string | null; itemLine: string; amountAgorot: number }
  | { ok: false; code: string; reason: string }

/** True when an 'issuing' claim is old enough to be reconciled like an 'unknown' one. */
export function isStaleIssuing(status: PaperlessIssueStatus | null | undefined, startedAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (status !== 'issuing' || !startedAt) return false
  const t = Date.parse(startedAt)
  return Number.isFinite(t) && nowMs - t > ISSUE_STALE_MS
}

/** D2 — the one rule set (UI tooltip reason AND the server's re-check). Order follows the decision text. */
export function billEligibility(i: EligibilityInput): Eligibility {
  const no = (code: string, reason: string): Eligibility => ({ ok: false, code, reason })
  if (!i.isAdmin) return no('not_admin', 'הפקה בפייפרלס זמינה למנהל המערכת בלבד')
  if (!isGiyus({ service_type: i.deal.service_type }, i.serviceName)) return no('not_giyus', 'הפקה בפייפרלס זמינה בשלב זה לעסקאות גיוס בלבד')
  if (i.event.status === 'cancelled') return no('cancelled', 'אירוע החיוב מבוטל')
  if (nonEmpty(i.event.invoice_number)) return no('has_invoice', 'כבר קיים מספר חשבון עסקה באירוע זה')
  if (i.deal.needs_approval && !i.deal.approved_at) return no('unapproved', 'העסקה ממתינה לאישור — לא ניתן להפיק מסמכים')
  if (!nonEmpty(i.clientPaperlessId)) return no('unlinked', 'יש לקשר את הלקוח לפייפרלס (עמוד הלקוחות)')
  const cf = i.deal.custom_fields ?? {}
  // Repair 74: an advance (מקדמה) needs no candidate — the position number is still required.
  const missing = missingNumbersReason(cf, i.chargeType)
  if (missing) return no('missing_numbers', missing)
  const positionNumber = nonEmpty(cf.position_number)!
  const candidateNumber = nonEmpty(cf.candidate_number)
  const amountAgorot = toAgorot(i.event.amount)
  if (!(amountAgorot > 0)) return no('bad_amount', 'סכום החיוב חייב להיות גדול מאפס')
  if (i.chargeType === DASH) return no('bad_charge_type', 'לא ניתן לקבוע את סוג החיוב (מקדמה / אחוז)')
  const st = i.event.paperless_issue_status ?? null
  if (st === 'issuing') {
    return isStaleIssuing(st, i.event.paperless_issue_started_at, i.nowMs)
      ? no('stale_issuing', 'ההפקה נתקעה — יש לבדוק בפייפרלס אם המסמך הופק')
      : no('issuing', 'הפקה בפייפרלס מתבצעת כרגע')
  }
  if (st === 'unknown') return no('unknown', 'תוצאת ההפקה אינה ודאית — יש לבדוק בפייפרלס לפני כל פעולה')
  if (st === 'issued') return no('issued', 'המסמך כבר הופק בפייפרלס')
  return { ok: true, positionNumber, candidateNumber, itemLine: buildItemLine(positionNumber, candidateNumber, i.chargeType), amountAgorot }
}

/**
 * D3 — the request body of PUT /api/invoices/create. ⚠️ Notify flags are INVERTED in Paperless:
 * 1 = DON'T notify (0 is the default and would e-mail / SMS the client). Always sent, always 1.
 * ⚠️ NO sCurrency: sending sCurrency:'ILS' makes Paperless demand a currency rate (iCode 17 "שער מטבע חסר", verified
 * live 2026-12-04) — the business currency (ILS) is the default when it is omitted.
 * No position name, no candidate name, no remark, no date. The preview uses a distinct sUniqueID so it can
 * never trip Paperless's one-minute duplicate guard for the real issue that follows it.
 */
export function buildBillPayload(p: { preview: boolean; eventId: string; paperlessClientId: string; itemLine: string; amountAgorot: number }) {
  return {
    type: {
      iType: 0,
      bIsPreview: p.preview,
      sUniqueID: p.preview ? `BHR-EV-${p.eventId}-PREVIEW` : `BHR-EV-${p.eventId}`,
      iNotifyClientByEmail: 1,
      iNotifyClientBySMS: 1,
    },
    client: { sPaperlessID: p.paperlessClientId },
    items: [{ sProductName: p.itemLine, dCount: 1, dPrice: fromAgorot(p.amountAgorot), bVAT0: false }],
  }
}

/** Storage path of the stored PDF: `<console client id>/<invoice number>.pdf` (never the S3 URL). */
export const pdfStoragePath = (clientId: string, invoiceNumber: string) => `${clientId}/${invoiceNumber}.pdf`

/** Download file name: `חשבון עסקה <N> - <client>.pdf` (characters illegal in file names removed). */
export function pdfDownloadName(invoiceNumber: string, clientName: string): string {
  const safe = clientName.replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  return `חשבון עסקה ${invoiceNumber} - ${safe}.pdf`
}

// ── Repair 58 — מספר הקצאה (Israel Invoices allocation number) ──────────────────────────────────────────
// Paperless returns it as `sTaxConfirm` (create response + documents.search) and prints it as "הקצאה מספר:".
// Verified read-only 2026-12-08: every Bill and InvoiceReceipt whose amount BEFORE VAT is ABOVE ₪5,000 carries one;
// ≤ ₪5,000 (incl. exactly 5,000.00) never does. Legal threshold since 2026-06-01: above ₪5,000 before VAT
// (Tax Authority directive 1/2025). Change this constant if the threshold changes.
export const ALLOCATION_THRESHOLD_AGOROT = 500_000

/** A clean allocation value, or null. Digits only; the preview placeholder (all zeros) counts as empty. */
export function cleanTaxConfirm(v: unknown): string | null {
  if (v == null) return null
  const s = String(v).trim()
  if (!/^\d{1,40}$/.test(s) || /^0+$/.test(s)) return null
  return s
}

/** True when a document of this amount (before VAT, agorot) should carry an allocation number but has none. */
export function allocationMissing(beforeVatAgorot: number, taxConfirm: unknown): boolean {
  return beforeVatAgorot > ALLOCATION_THRESHOLD_AGOROT && cleanTaxConfirm(taxConfirm) == null
}

// Repair 60 (2026-12-09): a document created THROUGH THE API gets no allocation number at create (bill 10184). Oren requests
// it per document in the Paperless UI ("שיוך מספר הקצאה" → "לקבל מרשות המיסים") and then refreshes it in the console.
export const MSG_NO_ALLOCATION =
  "לא התקבל מספר הקצאה. יש לבקש אותו בפייפרלס: פתח את המסמך ← תפריט הפעולות ← 'שיוך מספר הקצאה' ← 'לקבל מרשות המיסים', ואז ללחוץ כאן 'רענן מספר הקצאה'."
export const ALLOCATION_LABEL = 'מספר הקצאה'
export const REFRESH_ALLOCATION_LABEL = 'רענן מספר הקצאה'
export const MSG_ALLOCATION_STILL_EMPTY = 'פייפרלס עדיין לא החזיר מספר הקצאה — נסה שוב בעוד כמה דקות'
export const msgAllocationSaved = (n: string) => `מספר הקצאה ${n} נשמר`
/** Quiet line of the issue dialogs above the threshold. */
export const MSG_ALLOCATION_AFTER_ISSUE = 'מעל ₪5,000 לפני מע"מ — אחרי ההפקה יש לבקש מספר הקצאה בפייפרלס'

/** Repair 60 — the Paperless web app's page of one document (verified by Cowork in the UI, 2026-12-09); null without an id. */
export const PAPERLESS_WEB = 'https://www.paperless.tax'
export function paperlessDocumentUrl(documentId: string | null | undefined): string | null {
  const id = documentId == null ? '' : String(documentId).trim()
  return id ? `${PAPERLESS_WEB}/admin/document;sDocumentID=${encodeURIComponent(id)}` : null
}

/** Repair 60 — a NEW storage path for the copy that prints the allocation: `<path without .pdf>-alloc-<yyyymmddhhmmss>.pdf`. */
export function allocationPdfPath(basePath: string, now: Date): string {
  const ts = now.toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return basePath.replace(/\.pdf$/i, '') + `-alloc-${ts}.pdf`
}

/** Byte-for-byte equality of two files. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
