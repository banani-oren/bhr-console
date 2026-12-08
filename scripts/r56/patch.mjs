// Repair 56 — tiny UTF-8 patcher (keeps the file's own line endings). Usage in code: import { patchFile } from './patch.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
export function patchFile(file, pairs, append = '') {
  const raw = readFileSync(file, 'utf8')
  const crlf = raw.includes('\r\n')
  let s = raw.replace(/\r\n/g, '\n')
  for (const [a, b] of pairs) {
    const n = s.split(a).length - 1
    if (n !== 1) throw new Error(`${file}: expected 1 match, got ${n}: ${a.slice(0, 80)}`)
    s = s.replace(a, () => b)
  }
  s += append
  if (s.includes('\uFFFD')) throw new Error('U+FFFD in ' + file)
  writeFileSync(file, crlf ? s.replace(/\n/g, '\r\n') : s, 'utf8')
  console.log('patched', file)
}
