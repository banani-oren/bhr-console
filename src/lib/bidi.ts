// Repair 46 — a small, self-contained implementation of the Unicode bidirectional algorithm for ONE line of text in an
// RTL paragraph (Hebrew). jsPDF draws glyphs left-to-right in string order and does no bidi, so the report PDF feeds it
// the VISUAL order produced here. (Never "reverse the string": that breaks numbers, dates, ₪, %, Latin words.)
//
// Covers what the report contains: Hebrew (R), Latin (L), European digits (EN) with their separators/terminators
// (ES ET CS: "1,234.50", "05/12/2026", "30%", "₪"), whitespace and neutrals (quotes, parentheses, dashes).
// Rules implemented: W4, W5, W7, N1, N2, I1/I2 (base level 1) and L2 (reordering), plus bracket mirroring.
// Not implemented (not needed here): explicit embeddings/isolates, Arabic (AL/AN), multi-paragraph handling.

type Cls = 'R' | 'L' | 'EN' | 'ES' | 'ET' | 'CS' | 'WS' | 'ON'

const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' }

/** Invisible direction/format marks — stripped (the font has no glyph for them; the algorithm decides direction itself). */
export const stripFormatChars = (s: string) => s.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\u00A0/g, ' ')

function classify(ch: string): Cls {
  const c = ch.codePointAt(0)!
  if ((c >= 0x0590 && c <= 0x05ff) || (c >= 0xfb1d && c <= 0xfb4f)) return 'R'
  if (c >= 0x30 && c <= 0x39) return 'EN'
  if (ch === '+' || ch === '-') return 'ES'
  if (ch === ',' || ch === '.' || ch === '/' || ch === ':') return 'CS'
  if ((c >= 0x20a0 && c <= 0x20cf) || '#$%¢£¤¥°±‰'.includes(ch)) return 'ET'
  if (/\s/.test(ch)) return 'WS'
  if (/\p{L}/u.test(ch)) return 'L'
  return 'ON'
}

/** Logical → visual order for an RTL paragraph (base level 1). */
export function toVisualRtl(input: string): string {
  const chars = Array.from(stripFormatChars(input))
  const n = chars.length
  if (n === 0) return ''
  const t: Cls[] = chars.map(classify)

  // W4: a single ES/CS between two EN becomes EN.
  for (let i = 1; i < n - 1; i++) {
    if ((t[i] === 'ES' || t[i] === 'CS') && t[i - 1] === 'EN' && t[i + 1] === 'EN') t[i] = 'EN'
  }
  // W5: a run of ET adjacent to EN becomes EN.
  for (let i = 0; i < n; i++) {
    if (t[i] !== 'ET') continue
    let j = i
    while (j < n && t[j] === 'ET') j++
    if ((i > 0 && t[i - 1] === 'EN') || (j < n && t[j] === 'EN')) for (let k = i; k < j; k++) t[k] = 'EN'
    i = j - 1
  }
  // W6: remaining separators / terminators become neutral.
  for (let i = 0; i < n; i++) if (t[i] === 'ES' || t[i] === 'ET' || t[i] === 'CS') t[i] = 'ON'
  // W7: EN preceded (through weak chars) by strong L becomes L. sos = R for an RTL paragraph.
  let lastStrong: 'L' | 'R' = 'R'
  for (let i = 0; i < n; i++) {
    if (t[i] === 'L' || t[i] === 'R') lastStrong = t[i] as 'L' | 'R'
    else if (t[i] === 'EN' && lastStrong === 'L') t[i] = 'L'
  }
  // N1 / N2: neutrals take the direction of the surrounding strong text (EN counts as R) if both sides agree, else the embedding direction (R).
  const dir = (c: Cls): 'L' | 'R' | null => (c === 'L' ? 'L' : c === 'R' || c === 'EN' ? 'R' : null)
  for (let i = 0; i < n; i++) {
    if (t[i] !== 'WS' && t[i] !== 'ON') continue
    let j = i
    while (j < n && (t[j] === 'WS' || t[j] === 'ON')) j++
    const before = i === 0 ? 'R' : dir(t[i - 1])
    const after = j === n ? 'R' : dir(t[j])
    const d: 'L' | 'R' = before === after && before ? before : 'R'
    for (let k = i; k < j; k++) t[k] = d
    i = j - 1
  }

  // I1 / I2 with base level 1: R → 1, L → 2, EN → 2.
  const lvl = t.map((c) => (c === 'R' ? 1 : 2))
  // L2: from the highest level down to the lowest odd level, reverse every contiguous run at that level or higher.
  const order = chars.map((_, i) => i)
  const max = Math.max(...lvl)
  for (let level = max; level >= 1; level--) {
    for (let i = 0; i < n; i++) {
      if (lvl[order[i]] < level) continue
      let j = i
      while (j < n && lvl[order[j]] >= level) j++
      const seg = order.slice(i, j).reverse()
      for (let k = i; k < j; k++) order[k] = seg[k - i]
      i = j - 1
    }
  }
  // Mirror brackets that ended up in right-to-left runs (odd level).
  return order.map((idx) => (lvl[idx] % 2 === 1 && MIRROR[chars[idx]] ? MIRROR[chars[idx]] : chars[idx])).join('')
}
