// Repair 46 — the pure part of "דוח חיוב ללקוח", SHARED by the print window (billingReport.ts, Repair 44) and the
// real PDF file (billingReportPdf.ts). One place for the field list, the labels and the formatting, so the two
// outputs can never drift. Pure: no supabase, no DOM, no finance.ts (so it also runs under plain Node for QA).

export type ReportBlock = {
  isGiyus: boolean
  dealId: string
  eventIndex: number
  positionNumber: string
  positionName: string
  candidateName: string
  workStartDate: string
  salaryLabel: string
  salary: string
  commissionPercent: string
  chargeType: string
  description: string
  amountAgorot: number
  invoiceNumber: string
  /** Repair 51: dd/MM/yyyy or '—' */
  invoiceDate: string
  /** Repair 51: תאריך תשלום צפוי, dd/MM/yyyy or '—' */
  dueDate: string
}

export type BillingReportData = {
  clientName: string
  businessNumber: string | null
  blocks: ReportBlock[]
  totalAgorot: number
  fileTitle: string
}

export const DASH = '—'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' })
export const money = (agorot: number) => ILS.format(agorot / 100)

/** "YYYY-MM-DD…" → "dd/MM/yyyy" (pure string reformat — no timezone drift). */
export function isoToDmy(iso: string | null | undefined): string {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  return m ? `${m[3]}/${m[2]}/${m[1]}` : DASH
}

/** Today in Asia/Jerusalem as { dmy: dd/MM/yyyy, dashed: dd-MM-yyyy }. */
export function todayJerusalem(): { dmy: string; dashed: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem',
  }).formatToParts(new Date())
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const d = get('day'), mo = get('month'), y = get('year')
  return { dmy: `${d}/${mo}/${y}`, dashed: `${d}-${mo}-${y}` }
}

export const COMPANY = {
  name: 'BANANI HR',
  address: 'מנחם בגין 44, תל אביב',
  phone: '052-2331135',
  email: 'oren@banani-hr.com',
  web: 'banani-hr.com',
}

/** The label/value rows of one block — [label, value, bold?]. THE field list (גיוס vs. other services). */
export function blockRows(b: ReportBlock): Array<[string, string, boolean?]> {
  return b.isGiyus
    ? [
        ['מספר משרה', b.positionNumber],
        ['שם המשרה', b.positionName],
        ['שם המועמד', b.candidateName],
        ['תאריך תחילת עבודה', b.workStartDate],
        [b.salaryLabel, b.salary],
        ['אחוז עמלה', b.commissionPercent],
        ['סוג החיוב', b.chargeType],
        ['סכום החיוב לפני מע"מ', money(b.amountAgorot), true],
        ['מספר חשבון עסקה', b.invoiceNumber],
        ['תאריך הפקה', b.invoiceDate],
        ['תאריך תשלום צפוי', b.dueDate],
      ]
    : [
        ['תיאור', b.description],
        ['סכום החיוב לפני מע"מ', money(b.amountAgorot), true],
        ['מספר חשבון עסקה', b.invoiceNumber],
        ['תאריך הפקה', b.invoiceDate],
        ['תאריך תשלום צפוי', b.dueDate],
      ]
}

/** Repair 51: file name of a downloaded report — "דוח חיוב - <client> - <invoice N or dd-MM-yyyy>.pdf", Windows-safe. */
export function reportFileName(clientName: string, invoiceNumbers: Array<string | null | undefined>): string {
  const nums = invoiceNumbers.map((n) => (n ?? '').trim()).filter(Boolean)
  const tail = invoiceNumbers.length === 1 && nums.length === 1 ? nums[0] : todayJerusalem().dashed
  const safe = (x: string) =>
    // eslint-disable-next-line no-control-regex
    x.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')
  return `${safe(`דוח חיוב - ${clientName} - ${tail}`)}.pdf`
}
