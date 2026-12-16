// Repair 78 — export of the "רווח והפסד" table: CSV (UTF-8 BOM, Excel-friendly) and a landscape Hebrew PDF (jsPDF +
// the embedded Noto Sans Hebrew + bidi.ts — the Repair 46 / 69 pattern). Download only. Amounts before VAT, whole shekels.
import { jsPDF } from 'jspdf'
import { toVisualRtl } from './bidi'
import { loadPdfFonts, type PdfFonts } from './billingReportPdf'

export type PnlExportRow = { label: string; level: 'section' | 'account' | 'subtotal' | 'net' | 'idit'; months: (number | null)[]; total: number | null }
export type PnlExportData = { title: string; subtitle: string; generatedAt: string; rows: PnlExportRow[] }
export const MONTH_SHORT = ["ינו'", "פבר'", 'מרץ', "אפר'", 'מאי', 'יוני', 'יולי', "אוג'", "ספט'", "אוק'", "נוב'", "דצמ'"]

const whole = (ag: number | null) => (ag === null ? '' : String(Math.round(ag / 100)))
const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
export function pnlCsv(d: PnlExportData): string {
  const head = ['חשבון', ...MONTH_SHORT, 'סה"כ']
  const lines = [[d.title], [d.subtitle], head, ...d.rows.map((r) => [r.level === 'idit' ? `  ${r.label}` : r.label, ...r.months.map(whole), whole(r.total)])]
  return '﻿' + lines.map((l) => l.map((c) => csvCell(String(c))).join(',')).join('\r\n')
}
export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

const FONT = 'NotoSansHebrew'
const W = 297, H = 210, M = 8
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const num = (ag: number | null) => (ag === null ? '' : ag < 0 ? `-${nf.format(Math.round(-ag / 100))}` : nf.format(Math.round(ag / 100)))
function textR(doc: jsPDF, s: string, x: number, y: number) { const v = toVisualRtl(s); doc.text(v, x - doc.getTextWidth(v), y, { isInputVisual: true, isOutputVisual: true }) }
function textL(doc: jsPDF, s: string, x: number, y: number) { doc.text(s, x, y) }

export function buildPnlPdf(d: PnlExportData, fonts: PdfFonts): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true })
  doc.addFileToVFS('NotoSansHebrew-Regular.ttf', fonts.regularB64); doc.addFont('NotoSansHebrew-Regular.ttf', FONT, 'normal')
  doc.addFileToVFS('NotoSansHebrew-Bold.ttf', fonts.boldB64); doc.addFont('NotoSansHebrew-Bold.ttf', FONT, 'bold')
  const labelW = 62, colW = (W - 2 * M - labelW) / 13
  // RTL: the label on the right, then ינו' … דצמ', סה"כ leftmost
  const colRight = (i: number) => W - M - labelW - i * colW // right edge of column i (0 = ינו')
  let y = M + 6
  const header = () => {
    doc.setFont(FONT, 'bold'); doc.setFontSize(13); textR(doc, d.title, W - M, y); y += 6
    doc.setFont(FONT, 'normal'); doc.setFontSize(8.5); textR(doc, d.subtitle, W - M, y); textL(doc, toVisualRtl(`הופק ${d.generatedAt}`), M, y); y += 6
    doc.setFont(FONT, 'bold'); doc.setFontSize(8)
    textR(doc, 'חשבון', W - M, y)
    ;[...MONTH_SHORT, 'סה"כ'].forEach((m, i) => textR(doc, m, colRight(i) - 1, y))
    y += 1.5; doc.setDrawColor(150); doc.line(M, y, W - M, y); y += 4
  }
  header()
  for (const r of d.rows) {
    if (y > H - M) { doc.addPage(); y = M + 6; header() }
    const bold = r.level === 'section' || r.level === 'subtotal' || r.level === 'net'
    doc.setFont(FONT, bold ? 'bold' : 'normal'); doc.setFontSize(r.level === 'idit' ? 7 : 8)
    doc.setTextColor(r.level === 'idit' ? 110 : 17)
    let label = r.level === 'account' || r.level === 'idit' ? `  ${r.label}` : r.label
    while (label.length > 2 && doc.getTextWidth(toVisualRtl(label)) > labelW - 2) label = label.slice(0, -2) + '…'
    textR(doc, label, W - M, y)
    r.months.forEach((v, i) => { const s = num(v); if (s) doc.text(s, colRight(i) - 1 - doc.getTextWidth(s), y) })
    const t = num(r.total); if (t) doc.text(t, colRight(12) - 1 - doc.getTextWidth(t), y)
    if (r.level === 'subtotal' || r.level === 'net') { doc.setDrawColor(200); doc.line(M, y + 1.2, W - M, y + 1.2) }
    y += r.level === 'idit' ? 3.6 : 4.4
    doc.setTextColor(17)
  }
  return doc
}
export async function downloadPnlPdf(d: PnlExportData, name: string) {
  const doc = buildPnlPdf(d, await loadPdfFonts())
  downloadBlob(new Blob([doc.output('arraybuffer')], { type: 'application/pdf' }), name)
}
