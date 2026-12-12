// Repair 65 Part C — "never paint the old version". node scripts/r65/noflash.mjs <phase-label> [desktop|mobile|both]
// Reuses ONE persistent (warm) Chrome profile per surface across deploys: desktop "/" and mobile "/m/dashboard" (TEST admin).
// Every visit records, per loaded document: the document request (fromServiceWorker?), the main bundle that executed, the
// build id the page reports (<html data-build>), the time of the first app paint (#root gets content) — and screencast frames
// of the first ~8 s. A visit FAILS if more than one bundle painted, or the first painted bundle is not the server's current one.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { launch, OUT, BASE, sleep } from './cdp.mjs'
const label = process.argv[2] ?? 'visit'
const which = process.argv[3] ?? 'both'
const tmp = process.env.TEMP.split(String.fromCharCode(92)).join('/')
const RECORDER = `(() => {
  const KEY = 'r65_paints'
  const rec = (o) => { try { const a = JSON.parse(sessionStorage.getItem(KEY) || '[]'); a.push(o); sessionStorage.setItem(KEY, JSON.stringify(a)) } catch (e) {} }
  const t0 = performance.timeOrigin
  const mark = () => {
    const s = [...document.querySelectorAll('script[type=module]')].map((x) => x.src).find((x) => /\\/assets\\/index-/.test(x)) || null
    const nav = performance.getEntriesByType('navigation')[0]
    rec({ at: Math.round(t0 + performance.now()), sincePageStart: Math.round(performance.now()), bundle: s && s.replace(/^.*\\/assets\\//, ''), build: document.documentElement.dataset.build || '(none — pre-Repair-65 bundle)', path: location.pathname, swServed: !!(nav && nav.workerStart > 0 && navigator.serviceWorker && navigator.serviceWorker.controller), controller: !!(navigator.serviceWorker && navigator.serviceWorker.controller) })
  }
  const watch = () => {
    const root = document.getElementById('root'); if (!root) return setTimeout(watch, 5)
    if (root.childElementCount) return mark()
    new MutationObserver((_, o) => { if (root.childElementCount) { o.disconnect(); requestAnimationFrame(mark) } }).observe(root, { childList: true })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch()
})()`

async function serverBundle() {
  const html = await (await fetch(BASE + '/?r65=' + Date.now(), { cache: 'no-store' })).text()
  return /\/assets\/(index-[\w-]+\.js)/.exec(html)?.[1] ?? null
}

async function visit(surface) {
  const mobile = surface === 'mobile'
  const width = mobile ? 375 : 1440
  const path = mobile ? '/m/dashboard' : '/'
  const profile = `${tmp}/r65-noflash-${surface}`
  const fresh = !existsSync(profile)
  const p = await launch('admin', width, { profile, mobile, noLogin: !fresh, height: mobile ? 812 : 1000 })
  if (fresh) { await p.nav(path, 6000); console.log(`[${surface}] warmed a new profile (logged in, SW installed)`) }
  const docs = []
  p.on((m) => {
    if (m.method === 'Network.responseReceived' && (m.params.type === 'Document' || /\/assets\/index-[\w-]+\.js/.test(m.params.response.url)))
      docs.push({ type: m.params.type, url: m.params.response.url.replace(BASE, ''), status: m.params.response.status, fromServiceWorker: !!m.params.response.fromServiceWorker, fromDiskCache: !!m.params.response.fromDiskCache })
  })
  const frames = []
  p.on((m) => {
    if (m.method !== 'Page.screencastFrame') return
    frames.push({ t: Date.now(), data: m.params.data })
    void p.send('Page.screencastFrameAck', { sessionId: m.params.sessionId })
  })
  await p.send('Network.enable')
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER })
  // a normal visit: a NEW navigation in the warm profile (like opening the app / typing the URL)
  await p.nav('about:blank', 300)
  await p.ev(`sessionStorage.removeItem('r65_paints')`)
  const expected = await serverBundle()
  const t0 = Date.now()
  await p.send('Page.startScreencast', { format: 'jpeg', quality: 55, everyNthFrame: 1 })
  await p.send('Page.navigate', { url: BASE + path })
  await sleep(9000)
  await p.send('Page.stopScreencast')
  const paints = JSON.parse(await p.ev(`sessionStorage.getItem('r65_paints') || '[]'`))
  const nowBuild = await p.ev('document.documentElement.dataset.build || null')
  const dir = `${OUT}/noflash-${label}-${surface}`
  mkdirSync(dir, { recursive: true })
  const kept = []
  // frame captures: every frame of the first 3 s, then one per second
  let lastKept = -1e9
  for (const f of frames) {
    const ms = f.t - t0
    if (ms <= 3000 || ms - lastKept >= 1000) { const name = `${String(ms).padStart(5, '0')}ms.jpg`; writeFileSync(`${dir}/${name}`, Buffer.from(f.data, 'base64')); kept.push(name); lastKept = ms }
  }
  const painted = [...new Set(paints.map((x) => x.bundle))]
  const ok = paints.length >= 1 && painted.length === 1 && painted[0] === expected
  const res = { label, surface, path, expectedBundle: expected, documents: docs, paints, paintedBundles: painted, buildNow: nowBuild, frames: kept.length, framesDir: dir, verdict: ok ? 'PASS — only the current version painted' : 'FAIL — another version painted (or none)' }
  writeFileSync(`${dir}/result.json`, JSON.stringify(res, null, 1))
  console.log(JSON.stringify(res, null, 1))
  p.close()
  return ok
}
let all = true
for (const s of which === 'both' ? ['desktop', 'mobile'] : [which]) all = (await visit(s)) && all
if (!all) process.exitCode = 1
