// helper for one-off source patches: CRLF-safe read/write (the working tree is CRLF, git normalizes)
import { readFileSync, writeFileSync } from 'node:fs'
export function load(path) {
  const raw = readFileSync(path, 'utf8')
  const crlf = raw.includes('\r\n')
  let s = raw.replace(/\r\n/g, '\n')
  return {
    get s() { return s },
    set s(v) { s = v },
    cut(from, to, repl = '') {
      const i = s.indexOf(from); if (i < 0) throw new Error('missing start: ' + from.slice(0, 50))
      const j = s.indexOf(to, i + from.length); if (j < 0) throw new Error('missing end: ' + to.slice(0, 50))
      s = s.slice(0, i) + repl + s.slice(j)
    },
    rep(a, b) { if (!s.includes(a)) throw new Error('missing: ' + a.slice(0, 50)); s = s.replace(a, () => b) },
    save() { writeFileSync(path, crlf ? s.replace(/\n/g, '\r\n') : s) },
  }
}
