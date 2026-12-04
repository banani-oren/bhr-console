// Headless Chrome over raw CDP, throwaway profile, [TEST-R45] users only (Repair 45 QA).
// SAFETY: the page's fetch is wrapped BEFORE the app loads. Calls to the paperless-invoice edge function are answered
// from a scripted queue; `issue`, `reconcile` and `fetch_pdf` NEVER pass through to the real function, and `preview`
// passes through only when window.__r45.allowRealPreview === true (the single real preview of the phase).
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { state } from './lib.mjs'

export const OUT = process.env.TEMP.replace(/\\/g, '/') + '/r45-qa'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const GUARD = `(() => {
  const orig = window.fetch.bind(window)
  window.__r45 = { queue: { preview: [], issue: [], reconcile: [], fetch_pdf: [] }, log: [], allowRealPreview: false, realPreviews: 0 }
  window.fetch = function (u, o) {
    const url = String((u && u.url) || u)
    if (url.includes('/functions/v1/paperless-invoice')) {
      let body = {}
      try { body = JSON.parse(o && o.body) } catch (e) {}
      const st = window.__r45
      st.log.push(body.action + (body.resolution ? ':' + body.resolution : ''))
      const q = st.queue[body.action]
      if (q && q.length) {
        const r = q.shift()
        return new Promise((res) => setTimeout(() => res(new Response(JSON.stringify(r.json), { status: r.status || 200, headers: { 'content-type': 'application/json' } })), r.delay || 80))
      }
      if (body.action === 'preview' && st.allowRealPreview && st.realPreviews < 1) { st.realPreviews++; return orig(u, o) }
      return Promise.resolve(new Response(JSON.stringify({ ok: false, code: 'qa_blocked', error: 'QA: no scripted response — real call blocked' }), { status: 200, headers: { 'content-type': 'application/json' } }))
    }
    return orig(u, o)
  }
})()`

export async function launch(role, width) {
  const users = state().users
  mkdirSync(OUT, { recursive: true })
  const prof = `${OUT}/profile-${role}-${width}`
  try { rmSync(prof, { recursive: true, force: true }) } catch { /* fresh */ }
  const dl = `${OUT}/downloads-${role}-${width}`
  try { rmSync(dl, { recursive: true, force: true }) } catch { /* fresh */ }
  mkdirSync(dl, { recursive: true })
  const port = 9300 + Math.floor(Math.random() * 500)
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', `--window-size=${width},1000`, 'about:blank',
  ], { stdio: 'ignore' })
  let list
  for (let i = 0; i < 40; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (list.length) break } catch { /* wait */ } await sleep(300) }
  const page = list.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0; const pend = new Map()
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id) } }
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) return 'EXC ' + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text)
    return r.result.result.value
  }
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64')); console.log('   shot', name) }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl.replace(/\//g, '\\') })
  await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: GUARD })
  const nav = async (url, wait = 3500) => { await send('Page.navigate', { url }); await sleep(wait) }
  const U = users[role]
  await nav('https://app.banani-hr.com/login')
  await ev(`(async()=>{const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
    const i=[...document.querySelectorAll('input')];set(i.find(x=>x.type==='email'||x.type==='text'),${JSON.stringify(U.email)});set(i.find(x=>x.type==='password'),${JSON.stringify(U.password)});
    document.querySelector('button[type=submit]').click();return 1})()`)
  await sleep(4500)
  const closePopups = () => ev(`[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='סגור')?.click()`)
  await closePopups()
  const api = {
    ev, send, shot, nav, sleep, dl, OUT, closePopups,
    downloads: () => readdirSync(dl),
    q: (action, ...items) => ev(`window.__r45.queue[${JSON.stringify(action)}].push(...${JSON.stringify(items)});1`),
    log: () => ev('JSON.stringify(window.__r45.log)').then(JSON.parse),
    clearLog: () => ev('window.__r45.log.length=0;1'),
    hscroll: () => ev('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),
    search: async (text) => {
      await ev(`(()=>{const s=document.querySelector('input[placeholder*="חפש"]')||document.querySelector('input[type=search]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(s,${JSON.stringify(text)});s.dispatchEvent(new Event('input',{bubbles:true}));return !!s})()`)
      await sleep(1200)
    },
    close: () => { try { ws.close() } catch { /* */ } chrome.kill() },
  }
  return api
}
