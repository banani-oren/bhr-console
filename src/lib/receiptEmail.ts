// Repair 56 — the thank-you e-mail Oren sends with a חשבונית מס/קבלה (texts approved by Oren 2026-12-08).
// Pure (no supabase, no DOM, no Deno): the SAME rules run in the browser dialog and in the send-billing-email edge
// function (copied by `npm run sync:edge`). No emoji, never "מקדמה", no mention of the warranty period.
import { SIGNATURE, UPSELL_TEXTS, chooseVariant, type UpsellKey } from '@/lib/billingEmail'

export const receiptSubject = (n: string) => `BANANI HR | חשבונית מס/קבלה ${n}`
export const receiptAttachmentName = (n: string) => `חשבונית מס-קבלה ${n} - BANANI HR.pdf`

export type ReceiptLineKind = 'giyus_first' | 'giyus_last' | 'hours' | 'training' | 'none'
type Numish = number | string | null | undefined

const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
/** "נובמבר 2026" from a YYYY-MM-DD (or YYYY-MM) string; '' when not a date. */
export function hebrewMonthYear(iso: string | null | undefined): string {
  const m = iso ? /^(\d{4})-(\d{2})/.exec(iso) : null
  if (!m) return ''
  const mi = Number(m[2]) - 1
  return mi >= 0 && mi < 12 ? `${HE_MONTHS[mi]} ${m[1]}` : ''
}

/**
 * Which line: גיוס → the Repair 46 first/last logic (chooseVariant: A advance + B first/single/middle = "first",
 * C = the last of ≥2 non-advance splits = "last"); שירות משאבי אנוש → hours; הדרכה → training; anything else → none.
 */
export function receiptLineKind(
  serviceName: string | null | undefined,
  ev: { event_index: number; advance_applied?: Numish },
  siblings: { event_index: number; advance_applied?: Numish; status?: string }[],
): ReceiptLineKind {
  const s = (serviceName ?? '').trim()
  if (s === 'גיוס') return chooseVariant(ev, siblings) === 'C' ? 'giyus_last' : 'giyus_first'
  if (s === 'שירות משאבי אנוש') return 'hours'
  if (s === 'הדרכה') return 'training'
  return 'none'
}

/** The line by type. Missing candidate / position / month / training name → the neutral wording (never "—", never an empty name). */
export function receiptLine(p: { kind: ReceiptLineKind; positionName?: string | null; candidateName?: string | null; monthIso?: string | null; trainingName?: string | null }): string | null {
  const pos = (p.positionName ?? '').trim()
  const cand = (p.candidateName ?? '').trim()
  switch (p.kind) {
    case 'giyus_first':
      return pos ? `אנחנו ממשיכים במלוא המרץ בתהליך הגיוס למשרה ${pos}.` : 'אנחנו ממשיכים במלוא המרץ בתהליך הגיוס.'
    case 'giyus_last':
      return `שמחים שהשלמנו יחד את תהליך הגיוס${pos ? ` למשרה ${pos}` : ''}, ומאחלים ${cand ? `ל${cand} ` : ''}הצלחה בתפקיד.`
    case 'hours': {
      const m = hebrewMonthYear(p.monthIso)
      return m ? `תודה על שיתוף הפעולה בחודש ${m}.` : 'תודה על שיתוף הפעולה.'
    }
    case 'training': {
      const t = (p.trainingName ?? '').trim()
      return t ? `שמחנו לקיים את ${t}, ותודה על שיתוף הפעולה.` : 'שמחנו לקיים את ההדרכה, ותודה על שיתוף הפעולה.'
    }
    default:
      return null
  }
}

export function buildReceiptBody(p: { receiptNumber: string; line: string | null; upsell: UpsellKey | null }): string {
  const lines = ['שלום,', '', `תודה, התשלום התקבל. מצורפת חשבונית מס/קבלה ${p.receiptNumber}.`, '']
  if (p.line) lines.push(p.line, '')
  if (p.upsell) lines.push(UPSELL_TEXTS[p.upsell], '')
  lines.push(SIGNATURE)
  return lines.join('\n')
}
