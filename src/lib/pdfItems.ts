// Repair 78 — PDF → positioned text items (pdfjs getTextContent). The pdfjs module is INJECTED so the same code runs in
// Node (scripts / unit tests: node_modules/pdfjs-dist) and in Deno (pnl-sync: npm:pdfjs-dist, same version). No new
// dependency: pdfjs-dist is already installed (pdf-parse's engine).

export type PdfItem = { str: string; x: number; y: number; w: number; h: number; page: number }

type TextItem = { str?: string; transform?: number[]; width?: number; height?: number }
type PdfPage = { getTextContent: () => Promise<{ items: TextItem[] }> }
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage>; destroy?: () => Promise<void> }
export type PdfjsLike = { getDocument: (src: Record<string, unknown>) => { promise: Promise<PdfDoc> } }

// ── Repair 80: runs from the OPERATOR LIST ──
// עידית's payroll software (מיכפל) draws every text run with a NEGATIVE font size (mirrored glyph advance); pdfjs's
// getTextContent loses most digits of such runs (e.g. "148.51" → "."). The operator list keeps them: each showText is one
// whole cell ("148.51", "הסנכה סמ" in visual order). pdfRuns walks the operators (CTM stack, text line matrix) and returns
// one item per showText at its anchor point, the text in LOGICAL order (Hebrew words un-reversed, word order flipped).
type OpList = { fnArray: number[]; argsArray: unknown[][] }
type OpsPage = { getOperatorList: () => Promise<OpList> }
type OpsDoc = { numPages: number; getPage: (n: number) => Promise<OpsPage>; destroy?: () => Promise<void> }
export type PdfjsOpsLike = { getDocument: (src: Record<string, unknown>) => { promise: Promise<OpsDoc> }; OPS: Record<string, number> }
type M6 = [number, number, number, number, number, number]
const mul = (a: number[], b: number[]): M6 => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]
const HEB = /[֐-׿]/
/** visual → logical for a mirrored run: word order reversed, letters of Hebrew words reversed ("ימואל.ב" → "ב.לאומי") */
export const mirroredToLogical = (s: string) => s.split(/(\s+)/).reverse().map((t) => (HEB.test(t) ? [...t].reverse().join('') : t)).join('').replace(/\s+/g, ' ').trim()

export async function pdfRuns(pdfjs: PdfjsOpsLike, data: Uint8Array): Promise<PdfItem[]> {
  const O = pdfjs.OPS
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise
  const out: PdfItem[] = []
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const ol = await (await doc.getPage(p)).getOperatorList()
      let ctm: M6 = [1, 0, 0, 1, 0, 0], lm: M6 = [1, 0, 0, 1, 0, 0], size = 0
      const stack: M6[] = []
      for (let i = 0; i < ol.fnArray.length; i++) {
        const f = ol.fnArray[i], a = ol.argsArray[i] as unknown[]
        if (f === O.save) stack.push(ctm)
        else if (f === O.restore) ctm = stack.pop() ?? ctm
        else if (f === O.transform) ctm = mul(a as number[], ctm)
        else if (f === O.paintFormXObjectBegin) { stack.push(ctm); if (Array.isArray(a[0])) ctm = mul(a[0] as number[], ctm) }
        else if (f === O.paintFormXObjectEnd) ctm = stack.pop() ?? ctm
        else if (f === O.beginText) lm = [1, 0, 0, 1, 0, 0]
        else if (f === O.setFont) size = Number(a[1]) || 0
        else if (f === O.moveText || f === O.setLeadingMoveText) lm = mul([1, 0, 0, 1, Number(a[0]), Number(a[1])], lm)
        else if (f === O.setTextMatrix) lm = (Array.isArray(a[0]) ? a[0] : a).slice(0, 6).map(Number) as M6
        else if (f === O.showText || f === O.showSpacedText) {
          const glyphs = (a[0] ?? []) as unknown[]
          const raw = glyphs.map((g) => (g && typeof g === 'object' ? String((g as { unicode?: string }).unicode ?? '') : '')).join('')
          if (!raw.trim()) continue
          const m = mul(lm, ctm)
          const str = size < 0 ? mirroredToLogical(raw) : raw.replace(/\s+/g, ' ').trim()
          out.push({ str, x: m[4], y: m[5], w: 0, h: Math.abs(size * Math.hypot(m[0], m[1])), page: p })
        }
      }
    }
  } finally {
    await doc.destroy?.()
  }
  return out
}

/** Every non-blank text run of every page: x / y = the run's origin (PDF points, y grows upwards), w = its width. */
export async function pdfItems(pdfjs: PdfjsLike, data: Uint8Array): Promise<PdfItem[]> {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise
  const out: PdfItem[] = []
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const tc = await page.getTextContent()
      for (const it of tc.items) {
        const str = (it.str ?? '').replace(/\s+/g, ' ')
        if (!str.trim() || !it.transform) continue
        out.push({ str, x: it.transform[4], y: it.transform[5], w: it.width ?? 0, h: it.height ?? Math.abs(it.transform[3] ?? 0), page: p })
      }
    }
  } finally {
    await doc.destroy?.()
  }
  return out
}
