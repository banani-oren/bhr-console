// Repair 46 — "דוח חיוב ללקוח" as a REAL PDF file (the second attachment of the e-mail to the client).
// Same content as the Repair 44 print window — the rows come from billingReportShared.blockRows — drawn with jsPDF and an
// embedded Hebrew TTF (Noto Sans Hebrew, SIL OFL 1.1 — public/fonts/OFL.txt). Hebrew mixed with numbers, dates, ₪ and %
// is ordered by bidi.ts; jsPDF only ever receives visual-order strings.
// Pure of the browser: fonts and the logo are passed in/imported as data, so QA can generate the PDF under plain Node.
import { jsPDF } from 'jspdf'
import { BRAND_LOGO_ASPECT, BRAND_LOGO_PNG } from './brandLogoData'
import { toVisualRtl } from './bidi'
import { COMPANY, blockRows, money, todayJerusalem, type BillingReportData, type ReportBlock } from './billingReportShared'

export type PdfFonts = { regularB64: string; boldB64: string }

const PAGE_W = 210
const PAGE_H = 297
const M = 14 // margin (mm)
const RIGHT = PAGE_W - M
const LEFT = M
const KEY_W = 50 // label column (mm), like the print window's 190px
const PAD = 3
const ROW_MIN = 8
const LINE_H = 4.8
const PURPLE: [number, number, number] = [124, 58, 237]
const INK: [number, number, number] = [17, 17, 17]
const MUTED: [number, number, number] = [85, 85, 85]
const TITLE: [number, number, number] = [76, 29, 149]

const FONT = 'NotoSansHebrew'

function fontToDoc(doc: jsPDF, fonts: PdfFonts) {
  doc.addFileToVFS('NotoSansHebrew-Regular.ttf', fonts.regularB64)
  doc.addFont('NotoSansHebrew-Regular.ttf', FONT, 'normal')
  doc.addFileToVFS('NotoSansHebrew-Bold.ttf', fonts.boldB64)
  doc.addFont('NotoSansHebrew-Bold.ttf', FONT, 'bold')
}

/** Draw a logical-order string right-aligned at x (visual order via bidi). */
function textR(doc: jsPDF, s: string, x: number, y: number) {
  const v = toVisualRtl(s)
  // jsPDF runs its own bidi pass on every string; both flags = 'already visual, leave it alone'.
  doc.text(v, x - doc.getTextWidth(v), y, { isInputVisual: true, isOutputVisual: true })
}

/** Greedy word wrap in logical order; each line is measured in its own visual order. */
function wrap(doc: jsPDF, s: string, maxW: number): string[] {
  const words = s.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const tryLine = cur ? cur + ' ' + w : w
    if (cur && doc.getTextWidth(toVisualRtl(tryLine)) > maxW) {
      lines.push(cur)
      cur = w
    } else cur = tryLine
  }
  if (cur) lines.push(cur)
  return lines
}

function drawHeader(doc: jsPDF): number {
  const logoH = 15
  const logoW = logoH * BRAND_LOGO_ASPECT
  doc.addImage(BRAND_LOGO_PNG, 'PNG', RIGHT - logoW, M, logoW, logoH)
  const tx = RIGHT - logoW - 4
  doc.setTextColor(...INK)
  doc.setFont(FONT, 'bold'); doc.setFontSize(15)
  textR(doc, COMPANY.name, tx, M + 5)
  doc.setFont(FONT, 'normal'); doc.setFontSize(9.5); doc.setTextColor(...MUTED)
  textR(doc, COMPANY.address, tx, M + 10)
  textR(doc, `${COMPANY.phone} · ${COMPANY.email} · ${COMPANY.web}`, tx, M + 14.5)
  const lineY = M + logoH + 3
  doc.setDrawColor(...PURPLE); doc.setLineWidth(0.6)
  doc.line(LEFT, lineY, RIGHT, lineY)
  return lineY + 9
}

function blockHeight(doc: jsPDF, b: ReportBlock, valW: number): number {
  return blockRows(b).reduce((h, [, v, strong]) => {
    doc.setFont(FONT, strong ? 'bold' : 'normal'); doc.setFontSize(10)
    return h + Math.max(ROW_MIN, wrap(doc, v, valW).length * LINE_H + 3.4)
  }, 0)
}

function drawBlock(doc: jsPDF, b: ReportBlock, top: number): number {
  const valW = RIGHT - LEFT - KEY_W - PAD * 2
  const total = blockHeight(doc, b, valW)
  doc.setDrawColor(229, 231, 235); doc.setLineWidth(0.3)
  doc.roundedRect(LEFT, top, RIGHT - LEFT, total, 1.5, 1.5, 'S')
  let y = top
  blockRows(b).forEach(([k, v, strong], i) => {
    doc.setFont(FONT, strong ? 'bold' : 'normal'); doc.setFontSize(10)
    const lines = wrap(doc, v, valW)
    const h = Math.max(ROW_MIN, lines.length * LINE_H + 3.4)
    if (i % 2 === 1) {
      doc.setFillColor(249, 247, 255)
      doc.rect(LEFT + 0.15, y + 0.1, RIGHT - LEFT - 0.3, h - 0.2, 'F')
    }
    if (i > 0) { doc.setDrawColor(240, 238, 251); doc.setLineWidth(0.2); doc.line(LEFT + 0.3, y, RIGHT - 0.3, y) }
    const base = y + 5.4
    doc.setFont(FONT, 'normal'); doc.setFontSize(10); doc.setTextColor(...MUTED)
    textR(doc, k, RIGHT - PAD, base)
    doc.setFont(FONT, strong ? 'bold' : 'normal'); doc.setTextColor(...INK)
    lines.forEach((ln, li) => textR(doc, ln, RIGHT - PAD - KEY_W, base + li * LINE_H))
    y += h
  })
  return top + total
}

/** Builds the report PDF. Returns the document (use .output('arraybuffer')). */
export function buildBillingReportPdf(data: BillingReportData, fonts: PdfFonts): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  fontToDoc(doc, fonts)
  doc.setProperties({ title: data.fileTitle, author: 'BANANI HR', subject: 'דוח חיוב ללקוח' })
  let y = drawHeader(doc)

  doc.setFont(FONT, 'bold'); doc.setFontSize(20); doc.setTextColor(...TITLE)
  textR(doc, 'דוח חיוב', RIGHT, y)
  y += 8
  doc.setFont(FONT, 'normal'); doc.setFontSize(10.5); doc.setTextColor(...MUTED)
  const { dmy } = todayJerusalem()
  const meta = [`לקוח: ${data.clientName}`, data.businessNumber ? `מספר עסק: ${data.businessNumber}` : null, `תאריך: ${dmy}`].filter(Boolean).join('      ')
  const metaLines = wrap(doc, meta, RIGHT - LEFT)
  metaLines.forEach((ln, i) => textR(doc, ln, RIGHT, y + i * LINE_H))
  y += metaLines.length * LINE_H + 6

  const valW = RIGHT - LEFT - KEY_W - PAD * 2
  for (const b of data.blocks) {
    const h = blockHeight(doc, b, valW)
    if (y + h > PAGE_H - M - 30 && y > 60) { doc.addPage(); y = drawHeader(doc) }
    y = drawBlock(doc, b, y) + 5
  }

  const footH = 22
  if (y + footH > PAGE_H - M) { doc.addPage(); y = drawHeader(doc) }
  y += 3
  doc.setDrawColor(...PURPLE); doc.setLineWidth(0.6); doc.line(LEFT, y, RIGHT, y)
  y += 8
  doc.setTextColor(...INK)
  doc.setFont(FONT, 'bold'); doc.setFontSize(13)
  textR(doc, `סה"כ לפני מע"מ: ${money(data.totalAgorot)}`, RIGHT, y)
  y += 6
  doc.setFont(FONT, 'normal'); doc.setFontSize(9.5); doc.setTextColor(...MUTED)
  textR(doc, 'הסכומים אינם כוללים מע"מ', RIGHT, y)
  return doc
}

/** Browser helper: loads the two Hebrew TTFs from /fonts (base64). Shared with the attendance report PDF (Repair 52). */
export async function loadPdfFonts(): Promise<PdfFonts> {
  const load = async (name: string) => {
    const res = await fetch(`/fonts/${name}`)
    if (!res.ok) throw new Error('font')
    const bytes = new Uint8Array(await res.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(s)
  }
  const [regularB64, boldB64] = await Promise.all([load('NotoSansHebrew-Regular.ttf'), load('NotoSansHebrew-Bold.ttf')])
  return { regularB64, boldB64 }
}

/** Browser helper: loads the two TTFs from /fonts and returns the PDF bytes. */
export async function generateBillingReportPdf(data: BillingReportData): Promise<Uint8Array> {
  return new Uint8Array(buildBillingReportPdf(data, await loadPdfFonts()).output('arraybuffer'))
}
