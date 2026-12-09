// Headless Chrome over raw CDP against the LIVE app, throwaway profile, [TEST-R57] users only (Repair 58 QA (copied from Repair 56)).
// SAFETY: the page's fetch is wrapped BEFORE the app loads. From this harness these NEVER reach the real server:
//   paperless-receipt  preview / issue / reconcile / fetch_pdf   → scripted queue only (no Paperless call is possible)
//   paperless-invoice  (any action)                              → scripted queue only
//   send-billing-email (any kind)                                → scripted queue only (no e-mail can leave)
//   ms-oauth-start                                               → stub URL
// paperless-receipt "release" passes through: it only touches [TEST-R57] rows and never calls Paperless.
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { state } from './lib.mjs'

const BS = String.fromCharCode(92)
export const OUT = process.env.TEMP.split(BS).join('/') + '/r57-qa'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const GUARD = `(() => {
  const orig = window.fetch.bind(window)
  const st = window.__r56 = { queue: {}, reqs: [], failRpc: false, stubs: 0 }
  const resp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  window.fetch = function (u, o) {
    const url = String((u && u.url) || u)
    if (st.failRpc && url.includes('get_my_mail_connection')) return Promise.resolve(resp({ message: 'boom' }, 500))
    const m = /functions[/]v1[/](paperless-invoice|paperless-receipt|send-billing-email|ms-oauth-start)/.exec(url)
    if (m) {
      const fn = m[1]
      let body = {}
      try { body = JSON.parse(o && o.body) } catch (e) {}
      if (fn === 'paperless-receipt' && body.action === 'release') { st.reqs.push({ fn, body, passed: true }); return orig(u, o) }
      st.reqs.push({ fn, body })
      if (fn === 'ms-oauth-start') { st.stubs++; return Promise.resolve(resp({ ok: true, url: location.origin + '/profile?qa_stub=1' })) }
      const q = st.queue[fn]
      if (q && q.length) { const r = q.shift(); return new Promise((res) => setTimeout(() => res(resp(r.json, r.status || 200)), r.delay || 80)) }
      return Promise.resolve(resp({ ok: false, code: 'qa_blocked', error: 'QA: no scripted response — real call blocked' }))
    }
    return orig(u, o)
  }
})()`

export async function launch(role, width) {
  const users = state().users
  mkdirSync(OUT, { recursive: true })
  const prof = `${OUT}/profile-${role}-${width}-${Date.now()}`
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
  await send('Page.enable'); await send('Runtime.enable'); await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: GUARD })
  const nav = async (url, wait = 3500) => { await send('Page.navigate', { url }); await sleep(wait) }
  const U = users[role]
  await nav((process.env.R57_BASE ?? 'https://app.banani-hr.com') + '/login')
  await ev(`(async()=>{const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
    const i=[...document.querySelectorAll('input')];set(i.find(x=>x.type==='email'||x.type==='text'),${JSON.stringify(U.email)});set(i.find(x=>x.type==='password'),${JSON.stringify(U.password)});
    document.querySelector('button[type=submit]').click();return 1})()`)
  await sleep(4500)
  const api = {
    ev, send, shot, nav, sleep, OUT,
    q: (fn, ...items) => ev(`(window.__r56.queue[${JSON.stringify(fn)}] ||= []).push(...${JSON.stringify(items)});1`),
    reqs: (fn) => ev(`JSON.stringify(window.__r56.reqs.filter(r=>!${JSON.stringify(fn ?? '')}||r.fn===${JSON.stringify(fn ?? '')}))`).then(JSON.parse),
    clearReqs: () => ev('window.__r56.reqs.length=0;1'),
    closePopups: () => ev(`[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='סגור')?.click()`),
    hscroll: () => ev('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),
    count: (sel) => ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`),
    tid: (id, i = 0) => `document.querySelectorAll('[data-testid=${JSON.stringify(id)}]')[${i}]`,
    clickTid: (id, i = 0) => ev(`(()=>{const e=document.querySelectorAll('[data-testid="${id}"]')[${i}];if(!e)return false;e.click();return true})()`),
    text: (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`),
    clickText: (text, scope = 'document') => ev(`(()=>{const b=[...${scope}.querySelectorAll('button')].find(x=>x.innerText.trim()===${JSON.stringify(text)});if(!b)return false;b.click();return true})()`),
    wait: async (expr, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr) === true) return true; await sleep(250) } return false },
    setInput: (sel, v) => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const p=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(el,${JSON.stringify(v)});el.dispatchEvent(new Event('input',{bubbles:true}));return true})()`),
    close: () => { try { ws.close() } catch { /* */ } chrome.kill() },
  }
  return api
}
