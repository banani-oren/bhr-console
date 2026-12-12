// Repair 67: WCAG contrast of every bar colour (src/lib/moneyStateColors.ts) against the bar track and the card backgrounds.
import { readFileSync } from 'node:fs'
const src = readFileSync('src/lib/moneyStateColors.ts', 'utf8')
const fills = [...src.matchAll(/(\w+): \{ label: '([^']+)'.*?fill: '(#[0-9a-f]{6})'/g)].map((m) => ({ key: m[1], label: m[2], hex: m[3] }))
const track = src.match(/BAR_TRACK = '(#[0-9a-f]{6})'/)[1]
const L = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
const cr = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
// white card, the יעד החודש card (green-50/40 on white ≈ #f9fefb), the track
const bgs = { track, white: '#ffffff', targetCard: '#f9fefb' }
let ok = true
for (const f of fills) {
  const r = Object.fromEntries(Object.entries(bgs).map(([n, b]) => [n, Math.round(cr(f.hex, b) * 100) / 100]))
  const pass = Object.values(r).every((v) => v >= 3)
  ok &&= pass
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${f.key.padEnd(9)} ${f.label.padEnd(8)} ${f.hex}  ${JSON.stringify(r)}`)
}
console.log(`track ${track} vs white ${Math.round(cr(track, '#ffffff') * 100) / 100} (a light neutral, distinct from חסר)`)
if (!ok) process.exit(1)
