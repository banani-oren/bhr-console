// Repair 69 — "סיכום לעידית": the month's expense reconciliation as a Hebrew PDF, generated in the browser (jsPDF +
// the embedded Noto Sans Hebrew + bidi.ts — the Repair 46 / 52 pattern). Download only, never e-mailed in this phase.
// Content: month, totals, missing invoices, private expenses on the business cards, Paperless expenses without a payment.
import { jsPDF } from 'jspdf'
import { BRAND_LOGO_ASPECT, BRAND_LOGO_PNG } from './brandLogoData'
import { toVisualRtl } from './bidi'
import { COMPANY } from './billingReportShared'
import { loadPdfFonts, type PdfFonts } from './billingReportPdf'

export type ReconPdfRow = { date: string; name: string; source: string; amount: number; note?: string | null }
export type ReconPdfData = {
  monthLabel: string // "נובמבר 2026"
  generatedAt: string // dd/MM/yyyy HH:mm
  totals: { business: number; documented: number; pct: number; missing: number; vatAtRisk: number; suggested: number; pending: number }
  closedLine: string | null
  missing: ReconPdfRow[]
  privates: ReconPdfRow[]
  noPayment: ReconPdfRow[]
  /** Repair 72: "הערות שלי" — Oren's notes on charges of the month + the console's check result (omitted when empty) */
  notes?: ReconPdfNote[]
}
export type ReconPdfNote = { date: string; name: string; amount: number; note: string; result: string }

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fmtAgorot = (ag: number) => ILS.format(ag / 100)
const PAGE_W = 210, PAGE_H = 297, M = 12, RIGHT = PAGE_W - M, LEFT = M
const FONT = 'NotoSansHebrew'
const INK: [number, number, number] = [17, 17, 17]
const MUTED: [number, number, number] = [100, 100, 100]
const TITLE: [number, number, number] = [76, 29, 149]
const RED: [number, number, number] = [185, 28, 28]

function textR(doc: jsPDF, s: string, x: number, y: number) {
  const v = toVisualRtl(s)
  doc.text(v, x - doc.getTextWidth(v), y, { isInputVisual: true, isOutputVisual: true })
}
function fit(doc: jsPDF, s: string, maxW: number): string {
  if (doc.getTextWidth(toVisualRtl(s)) <= maxW) return s
  let t = s
  while (t.length > 1 && doc.getTextWidth(toVisualRtl(t + '…')) > maxW) t = t.slice(0, -1)
  return t + '…'
}

const COLS = [
  { key: 'date', label: 'תאריך', w: 22 },
  { key: 'name', label: 'בית עסק / ספק', w: 70 },
  { key: 'source', label: 'אמצעי', w: 30 },
  { key: 'amount', label: 'סכום', w: 26 },
  { key: 'note', label: 'הערה', w: RIGHT - LEFT - (22 + 70 + 30 + 26) },
] as const

export function buildReconPdf(data: ReconPdfData, fonts: PdfFonts): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  doc.addFileToVFS('NotoSansHebrew-Regular.ttf', fonts.regularB64)
  doc.addFont('NotoSansHebrew-Regular.ttf', FONT, 'normal')
  doc.addFileToVFS('NotoSansHebrew-Bold.ttf', fonts.boldB64)
  doc.addFont('NotoSansHebrew-Bold.ttf', FONT, 'bold')
  doc.setTextColor(...INK)
  let y = M
  const header = () => {
    const logoH = 11
    doc.addImage(BRAND_LOGO_PNG, 'PNG', RIGHT - logoH * BRAND_LOGO_ASPECT, M, logoH * BRAND_LOGO_ASPECT, logoH)
    const tx = RIGHT - logoH * BRAND_LOGO_ASPECT - 4
    doc.setFont(FONT, 'bold'); doc.setFontSize(13); doc.setTextColor(...INK)
    textR(doc, COMPANY.name, tx, M + 5)
    doc.setFont(FONT, 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED)
    textR(doc, COMPANY.address, tx, M + 9.5)
    y = M + 18
  }
  const need = (h: number) => { if (y + h > PAGE_H - M) { doc.addPage(); header() } }
  header()
  doc.setFont(FONT, 'bold'); doc.setFontSize(15); doc.setTextColor(...TITLE)
  textR(doc, `התאמת הוצאות — ${data.monthLabel}`, RIGHT, y); y += 6
  doc.setFont(FONT, 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED)
  textR(doc, `הופק ב-${data.generatedAt}${data.closedLine ? ' · ' + data.closedLine : ''}`, RIGHT, y); y += 7

  // totals
  const t = data.totals
  const lines: [string, string, boolean?][] = [
    ['חיובים עסקיים', fmtAgorot(t.business)],
    ['מתועדים בפייפרלס', `${fmtAgorot(t.documented)} (${t.pct}%)`],
    ['חסרה חשבונית', fmtAgorot(t.missing)],
    ['מע"מ תשומות בסיכון', fmtAgorot(t.vatAtRisk), true],
  ]
  if (t.suggested > 0) lines.push(['התאמות מוצעות שטרם אושרו', fmtAgorot(t.suggested)])
  if (t.pending > 0) lines.push(['ממתין לנתוני פייפרלס', fmtAgorot(t.pending)])
  doc.setFontSize(10)
  for (const [k, v, strong] of lines) {
    doc.setFont(FONT, strong ? 'bold' : 'normal'); doc.setTextColor(...(strong ? RED : INK))
    textR(doc, k, RIGHT, y)
    textR(doc, v, RIGHT - 60, y)
    y += 5.2
  }
  y += 3

  const section = (title: string, rows: ReconPdfRow[], empty: string) => {
    need(16)
    doc.setFont(FONT, 'bold'); doc.setFontSize(11); doc.setTextColor(...TITLE)
    textR(doc, `${title} (${rows.length}${rows.length ? ' · ' + fmtAgorot(rows.reduce((s, r) => s + r.amount, 0)) : ''})`, RIGHT, y); y += 5.5
    if (!rows.length) { doc.setFont(FONT, 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED); textR(doc, empty, RIGHT, y); y += 7; return }
    const head = () => {
      doc.setFont(FONT, 'bold'); doc.setFontSize(8.3); doc.setTextColor(...MUTED)
      let x = RIGHT
      for (const c of COLS) { textR(doc, c.label, x - 1, y); x -= c.w }
      y += 1.6; doc.setDrawColor(200, 200, 200); doc.line(LEFT, y, RIGHT, y); y += 3.6
    }
    head()
    doc.setFont(FONT, 'normal'); doc.setFontSize(8.3); doc.setTextColor(...INK)
    for (const r of rows) {
      if (y + 5 > PAGE_H - M) { doc.addPage(); header(); head(); doc.setFont(FONT, 'normal'); doc.setFontSize(8.3); doc.setTextColor(...INK) }
      const cells: Record<string, string> = { date: r.date, name: r.name, source: r.source, amount: fmtAgorot(r.amount), note: r.note ?? '' }
      let x = RIGHT
      for (const c of COLS) { textR(doc, fit(doc, cells[c.key], c.w - 2), x - 1, y); x -= c.w }
      y += 4.6
    }
    y += 4
  }
  section('חסרה חשבונית', data.missing, 'אין חיובים בלי חשבונית בחודש הזה')
  section('הוצאות פרטיות בכרטיסים העסקיים', data.privates, 'אין הוצאות פרטיות בחודש הזה')
  section('הוצאות בפייפרלס בלי תשלום שנמצא', data.noPayment, 'כל ההוצאות בפייפרלס נמצאו בחיובים')
  // Repair 72: הערות שלי
  if (data.notes?.length) {
    need(16)
    doc.setFont(FONT, 'bold'); doc.setFontSize(11); doc.setTextColor(...TITLE)
    textR(doc, `הערות שלי (${data.notes.length})`, RIGHT, y); y += 5.5
    const wrap = (label: string, text: string, color: [number, number, number]) => {
      doc.setFont(FONT, 'normal'); doc.setFontSize(8.3); doc.setTextColor(...color)
      const clean = text.replace(/[\u2705\u274C\u26A0\uFE0F]/g, '').replace(/\s{2,}/g, ' ').trim() // the PDF font has no emoji glyphs
      const parts = doc.splitTextToSize(`${label}: ${clean}`, RIGHT - LEFT - 6) as string[]
      for (const part of parts) { need(4.6); textR(doc, part, RIGHT - 4, y); y += 4.2 }
    }
    for (const n of data.notes) {
      need(14)
      doc.setFont(FONT, 'bold'); doc.setFontSize(8.6); doc.setTextColor(...INK)
      textR(doc, `${n.date} · ${fit(doc, n.name, 90)} · ${fmtAgorot(n.amount)}`, RIGHT, y); y += 4.4
      wrap('הערה', n.note, INK)
      wrap('בדיקה', n.result, MUTED)
      y += 2
    }
  }
  // footer on every page
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFont(FONT, 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED)
    textR(doc, `עמוד ${p} מתוך ${pages} · ${COMPANY.name} · ${COMPANY.email}`, RIGHT, PAGE_H - 6)
  }
  return doc
}

export async function downloadReconPdf(data: ReconPdfData, fileName: string): Promise<void> {
  const doc = buildReconPdf(data, await loadPdfFonts())
  const blob = new Blob([doc.output('arraybuffer')], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = fileName
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

/** Repair 70: the same PDF as bytes (attached to the draft to עידית by the invoice-mail-search function). */
export async function reconPdfBytes(data: ReconPdfData): Promise<Uint8Array> {
  const doc = buildReconPdf(data, await loadPdfFonts())
  return new Uint8Array(doc.output('arraybuffer'))
}
