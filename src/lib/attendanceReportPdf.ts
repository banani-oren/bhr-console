// Repair 52 — "דוח נוכחות" of one employee for one month as a real PDF (jsPDF + the embedded Noto Sans Hebrew of
// Repair 46 + bidi.ts). The SAME day model as the screen (attendanceMonth.ts → buildMonthDays / monthTotals): every
// calendar day ascending, pairs stacked inside their day, weekends / holidays / absences / missing / open pairs named,
// totals, and the approval line. Repair 53: + "בונוס החודש (לידיעה)" after them (the only shekel figures; no
// per-deal amount). Pure of the browser except generateAttendanceReportPdf.
import { jsPDF } from 'jspdf'
import { BRAND_LOGO_ASPECT, BRAND_LOGO_PNG } from './brandLogoData'
import { toVisualRtl } from './bidi'
import { COMPANY, todayJerusalem } from './billingReportShared'
import { loadPdfFonts, type PdfFonts } from './billingReportPdf'
import { formatHours, formatTime } from './attendance'
import { ABSENCE_LABEL, HE_DAYS, monthLabel, type MonthDay, type MonthTotals } from './attendanceMonth'
import { monthBonusDealLine, type MonthBonus } from './bonusMonth'

export type AttendancePdfData = {
  employeeName: string
  monthKey: string // YYYY-MM
  days: MonthDay[]
  totals: MonthTotals
  /** "אושר על ידי {name} בתאריך dd/MM/yyyy HH:mm" — null = "טרם אושר" */
  approvedLine: string | null
  changedAfterApproval: boolean
  /** Repair 53: "בונוס החודש (לידיעה)" — information only, not covered by the approval. null / no model = no block. */
  bonus?: MonthBonus | null
  /** "dd/MM/yyyy HH:mm" for "חושב נכון ל-" */
  bonusAsOf?: string | null
}

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 0, maximumFractionDigits: 2 })

const PAGE_W = 210
const PAGE_H = 297
const M = 12
const RIGHT = PAGE_W - M
const LEFT = M
const FONT = 'NotoSansHebrew'
const LINE_H = 4.4
const PURPLE: [number, number, number] = [124, 58, 237]
const INK: [number, number, number] = [17, 17, 17]
const MUTED: [number, number, number] = [100, 100, 100]
const TITLE: [number, number, number] = [76, 29, 149]

// Columns, right to left (mm).
const COLS: Array<{ key: 'date' | 'status' | 'in' | 'out' | 'hours' | 'note'; label: string; w: number }> = [
  { key: 'date', label: 'תאריך', w: 25 },
  { key: 'status', label: 'סטטוס', w: 38 },
  { key: 'in', label: 'כניסה', w: 15 },
  { key: 'out', label: 'יציאה', w: 27 },
  { key: 'hours', label: 'שעות', w: 21 },
  { key: 'note', label: 'הערה', w: RIGHT - LEFT - (25 + 38 + 15 + 27 + 21) },
]

function textR(doc: jsPDF, s: string, x: number, y: number) {
  const v = toVisualRtl(s)
  doc.text(v, x - doc.getTextWidth(v), y, { isInputVisual: true, isOutputVisual: true })
}

/** Cut a logical string so its visual width fits (adds …). */
function fit(doc: jsPDF, s: string, maxW: number): string {
  if (doc.getTextWidth(toVisualRtl(s)) <= maxW) return s
  let t = s
  while (t.length > 1 && doc.getTextWidth(toVisualRtl(t + '…')) > maxW) t = t.slice(0, -1)
  return t + '…'
}

const DAY_NAME = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']

export function statusText(d: MonthDay): string {
  if (d.status === 'open_pair') return 'פתוח — חסרה יציאה'
  if (d.status === 'present') {
    if (d.type === 'weekend') return `${DAY_NAME[d.weekday]} · דווח`
    if (d.type === 'holiday') return `חג · ${d.holidayName ?? ''} · דווח`
    return 'נוכח'
  }
  if (d.absence && d.status.startsWith('absence:')) return ABSENCE_LABEL[d.absence.kind]
  if (d.status === 'missing') return 'אין דיווח'
  if (d.status === 'holiday') return `חג · ${d.holidayName ?? ''}`
  if (d.status === 'weekend') return DAY_NAME[d.weekday]
  if (d.erev) return 'ערב חג'
  return d.isToday ? 'היום' : 'עתיד'
}

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

function drawHeader(doc: jsPDF, data: AttendancePdfData): number {
  const logoH = 13
  const logoW = logoH * BRAND_LOGO_ASPECT
  doc.addImage(BRAND_LOGO_PNG, 'PNG', RIGHT - logoW, M, logoW, logoH)
  const tx = RIGHT - logoW - 4
  doc.setTextColor(...INK)
  doc.setFont(FONT, 'bold'); doc.setFontSize(13)
  textR(doc, COMPANY.name, tx, M + 5)
  doc.setFont(FONT, 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED)
  textR(doc, COMPANY.address, tx, M + 9.5)
  doc.setFont(FONT, 'bold'); doc.setFontSize(15); doc.setTextColor(...TITLE)
  textR(doc, 'דוח נוכחות חודשי', LEFT + 70, M + 6)
  doc.setFont(FONT, 'normal'); doc.setFontSize(9.5); doc.setTextColor(...INK)
  textR(doc, `${data.employeeName} · ${monthLabel(data.monthKey)}`, LEFT + 70, M + 11.5)
  const lineY = M + logoH + 2
  doc.setDrawColor(...PURPLE); doc.setLineWidth(0.5)
  doc.line(LEFT, lineY, RIGHT, lineY)
  return lineY + 4
}

function drawTableHead(doc: jsPDF, y: number): number {
  doc.setFillColor(243, 240, 255)
  doc.rect(LEFT, y, RIGHT - LEFT, 6.5, 'F')
  doc.setFont(FONT, 'bold'); doc.setFontSize(8.5); doc.setTextColor(...TITLE)
  let x = RIGHT
  for (const c of COLS) { textR(doc, c.label, x - 1.5, y + 4.5); x -= c.w }
  return y + 6.5
}

function dayLines(d: MonthDay) {
  const pairs = d.pairs
  const n = Math.max(1, pairs.length) + (pairs.filter((p) => !p.open).length > 1 ? 1 : 0)
  return { pairs, n }
}

export function buildAttendanceReportPdf(data: AttendancePdfData, fonts: PdfFonts): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  doc.addFileToVFS('NotoSansHebrew-Regular.ttf', fonts.regularB64)
  doc.addFont('NotoSansHebrew-Regular.ttf', FONT, 'normal')
  doc.addFileToVFS('NotoSansHebrew-Bold.ttf', fonts.boldB64)
  doc.addFont('NotoSansHebrew-Bold.ttf', FONT, 'bold')
  doc.setProperties({ title: attendancePdfFileName(data.employeeName, data.monthKey).replace(/\.pdf$/, ''), author: 'BANANI HR', subject: 'דוח נוכחות' })

  let y = drawHeader(doc, data)
  y = drawTableHead(doc, y)

  for (const d of data.days) {
    const { pairs, n } = dayLines(d)
    const h = n * LINE_H + 1.6
    if (y + h > PAGE_H - M - 6) {
      doc.addPage()
      y = drawTableHead(doc, drawHeader(doc, data))
    }
    // row background
    const fill: [number, number, number] | null =
      d.status === 'missing' ? [255, 247, 224]
        : d.status === 'open_pair' ? [254, 236, 236]
          : d.type === 'weekend' || d.type === 'holiday' ? [243, 244, 246]
            : null
    if (fill) { doc.setFillColor(...fill); doc.rect(LEFT, y, RIGHT - LEFT, h, 'F') }
    doc.setDrawColor(229, 231, 235); doc.setLineWidth(0.15); doc.line(LEFT, y + h, RIGHT, y + h)

    const base = y + 4
    let x = RIGHT
    const cell = (c: (typeof COLS)[number], lines: string[], style: { bold?: boolean; color?: [number, number, number] } = {}) => {
      doc.setFont(FONT, style.bold ? 'bold' : 'normal'); doc.setFontSize(8.3); doc.setTextColor(...(style.color ?? INK))
      lines.forEach((ln, i) => { if (ln) textR(doc, fit(doc, ln, c.w - 3), x - 1.5, base + i * LINE_H) })
      x -= c.w
    }
    const grey = d.type === 'weekend' || d.type === 'holiday'
    cell(COLS[0], [`${HE_DAYS[d.weekday]} ${dm(d.date)}`], { bold: true, color: grey ? MUTED : INK })
    const st = statusText(d)
    cell(COLS[1], [st], {
      bold: d.status === 'missing' || d.status === 'open_pair',
      color: d.status === 'open_pair' ? [185, 28, 28] : d.status === 'missing' ? [146, 64, 14] : grey ? MUTED : INK,
    })
    if (pairs.length === 0) {
      cell(COLS[2], ['—'], { color: MUTED }); cell(COLS[3], ['—'], { color: MUTED }); cell(COLS[4], ['—'], { color: MUTED })
      cell(COLS[5], [d.absence?.note ?? ''], { color: MUTED })
    } else {
      cell(COLS[2], pairs.map((p) => formatTime(p.inEntry.logged_at)))
      const outX = x
      doc.setFont(FONT, 'normal'); doc.setFontSize(8.3)
      pairs.forEach((p, i) => {
        // the status column already reads "פתוח — חסרה יציאה"; this cell only marks the missing exit
        const txt = p.outEntry ? formatTime(p.outEntry.logged_at) : d.checked ? 'חסרה יציאה' : 'פתוח'
        doc.setTextColor(...(p.outEntry ? INK : ([185, 28, 28] as [number, number, number])))
        textR(doc, fit(doc, txt, COLS[3].w - 3), outX - 1.5, base + i * LINE_H)
      })
      x -= COLS[3].w
      const hrs = pairs.map((p) => (p.open ? '—' : formatHours(Math.round(p.hours * 100) / 100)))
      if (pairs.filter((p) => !p.open).length > 1) hrs.push(`סה״כ ${formatHours(Math.round(d.hours * 100) / 100)}`)
      cell(COLS[4], hrs)
      cell(COLS[5], pairs.map((p) => p.outEntry?.notes ?? p.inEntry.notes ?? ''), { color: MUTED })
    }
    y += h
  }

  // ── totals + approval ──
  const t = data.totals
  const block = 40
  if (y + block > PAGE_H - M) { doc.addPage(); y = drawHeader(doc, data) }
  y += 6
  doc.setDrawColor(...PURPLE); doc.setLineWidth(0.5); doc.line(LEFT, y, RIGHT, y)
  y += 6
  doc.setFont(FONT, 'bold'); doc.setFontSize(10.5); doc.setTextColor(...TITLE)
  textR(doc, 'סיכום החודש', RIGHT, y)
  y += 6
  doc.setFont(FONT, 'normal'); doc.setFontSize(9); doc.setTextColor(...INK)
  const r1 = `סה״כ שעות: ${formatHours(Math.round(t.hours * 100) / 100)}   ·   שעות צפויות: ${formatHours(t.expectedHours)}   ·   ימי נוכחות: ${t.presentDays}   ·   ימי עבודה בחודש: ${t.workdays}`
  const r2 = `חופש: ${t.vacation}   ·   מחלה: ${t.sick}   ·   היעדרות ללא אישור: ${t.unexcused}   ·   ימים חסרים: ${t.missingDays}   ·   כניסות ללא יציאה: ${t.openPairs}`
  textR(doc, r1, RIGHT, y); y += 5.5
  textR(doc, r2, RIGHT, y); y += 9
  doc.setFont(FONT, 'bold'); doc.setFontSize(10.5)
  if (data.approvedLine) {
    doc.setTextColor(6, 95, 70)
    textR(doc, data.approvedLine, RIGHT, y)
    if (data.changedAfterApproval) {
      y += 5.5
      doc.setFont(FONT, 'normal'); doc.setFontSize(9); doc.setTextColor(146, 64, 14)
      textR(doc, 'הדוח שונה על ידי המנהל לאחר האישור', RIGHT, y)
    }
  } else {
    doc.setTextColor(150, 150, 150)
    textR(doc, 'טרם אושר', RIGHT, y)
  }
  y += 7
  doc.setFont(FONT, 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED)
  textR(doc, `הופק: ${todayJerusalem().dmy}`, RIGHT, y)

  // ── Repair 53: the month's bonus — information only, printed after the totals and the approval line ──
  const b = data.bonus
  if (b && b.has_model) {
    const need = 32 + Math.max(1, b.deals.length) * LINE_H
    if (y + need > PAGE_H - M) { doc.addPage(); y = drawHeader(doc, data) }
    y += 8
    doc.setDrawColor(...PURPLE); doc.setLineWidth(0.3); doc.line(LEFT, y, RIGHT, y)
    y += 6
    doc.setFont(FONT, 'bold'); doc.setFontSize(10.5); doc.setTextColor(...TITLE)
    textR(doc, `בונוס החודש (לידיעה)${b.is_current ? ' · עד כה' : ''}`, RIGHT, y)
    y += 6
    doc.setFont(FONT, 'normal'); doc.setFontSize(9); doc.setTextColor(...INK)
    const tier = b.tier_min != null ? `${ILS.format(b.tier_min)} ומעלה` : 'מתחת למדרגה הראשונה'
    textR(doc, `נספר לבונוס: ${ILS.format(b.counted_total)}   ·   מדרגה: ${tier}   ·   בונוס: ${ILS.format(b.bonus)}`, RIGHT, y)
    y += 5.5
    if (b.deals.length === 0) {
      doc.setTextColor(...MUTED)
      textR(doc, 'לא נסגרו עסקאות לבונוס בחודש זה', RIGHT, y); y += LINE_H
    } else {
      doc.setFontSize(8.5)
      for (const d of b.deals) {
        if (y + LINE_H > PAGE_H - M) { doc.addPage(); y = drawHeader(doc, data) + 2 }
        textR(doc, fit(doc, `• ${monthBonusDealLine(d)}`, RIGHT - LEFT), RIGHT, y); y += LINE_H
      }
    }
    if (data.bonusAsOf) {
      y += 1.5
      doc.setFontSize(8); doc.setTextColor(...MUTED)
      textR(doc, `חושב נכון ל-${data.bonusAsOf} · הבונוס אינו חלק מאישור הנוכחות`, RIGHT, y)
    }
  }
  return doc
}

/** דוח נוכחות - <name> - <MM-yyyy>.pdf (Windows-illegal characters stripped). */
export function attendancePdfFileName(employeeName: string, monthKey: string): string {
  const clean = employeeName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()
  return `דוח נוכחות - ${clean} - ${monthKey.slice(5, 7)}-${monthKey.slice(0, 4)}.pdf`
}

export async function generateAttendanceReportPdf(data: AttendancePdfData): Promise<Uint8Array> {
  return new Uint8Array(buildAttendanceReportPdf(data, await loadPdfFonts()).output('arraybuffer'))
}
