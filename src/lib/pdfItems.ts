// Repair 78 — PDF → positioned text items (pdfjs getTextContent). The pdfjs module is INJECTED so the same code runs in
// Node (scripts / unit tests: node_modules/pdfjs-dist) and in Deno (pnl-sync: npm:pdfjs-dist, same version). No new
// dependency: pdfjs-dist is already installed (pdf-parse's engine).

export type PdfItem = { str: string; x: number; y: number; w: number; h: number; page: number }

type TextItem = { str?: string; transform?: number[]; width?: number; height?: number }
type PdfPage = { getTextContent: () => Promise<{ items: TextItem[] }> }
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage>; destroy?: () => Promise<void> }
export type PdfjsLike = { getDocument: (src: Record<string, unknown>) => { promise: Promise<PdfDoc> } }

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
