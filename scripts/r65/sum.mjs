// condense noflash.mjs output (stdin) — one block per surface
let s = ''
process.stdin.on('data', (d) => (s += d)).on('end', () => {
  for (const b of s.split(/\n(?=\{)/)) {
    try { const j = JSON.parse(b.slice(b.indexOf('{'))); console.log(j.surface, 'expected', j.expectedBundle, '\n docs', JSON.stringify(j.documents.map((x) => [x.type, x.url, x.fromServiceWorker ? 'SW' : 'network'])), '\n paints', JSON.stringify(j.paints.map((p) => [p.sincePageStart + 'ms', p.bundle, p.build])), '\n', j.verdict, '· frames', j.frames, j.framesDir) } catch { if (b.trim()) console.log(b.slice(0, 200)) }
  }
})
