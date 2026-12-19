// Headless Chrome over raw CDP against the LIVE app, throwaway profile, [TEST-R82] users only (copied from Repair 81).
// SAFETY: the page's fetch is wrapped BEFORE the app loads. These functions can NEVER reach the real server from this harness:
//   send-*, paperless-*, invoice-mail-search, pnl-sync            → scripted queue only (no e-mail, no Paperless call can leave)
//   ms-oauth-start                                                 → stub URL (no Microsoft redirect)
// Optional per-test failure / delay injection for REST calls (st.failMatch / st.delayMatch) to exercise error + loading states.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { state } from './lib.mjs'

const BS = String.fromCharCode(92)
export const OUT = process.env.TEMP.split(BS).join('/') + '/r82-qa'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

const GUARD = `(() => {
  const orig = window.fetch.bind(window)
  const st = window.__r82 = { queue: {}, reqs: [], failMatch: null, delayMatch: null, delayMs: 0, stubs: 0, rest: [] }
  const resp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  window.fetch = function (u, o) {
    const url = String((u && u.url) || u)
    const m = /functions[/]v1[/](send-payment-reminder|send-billing-email|paperless-invoice|paperless-expenses|paperless-receipt|invoice-mail-search|pnl-sync|ms-oauth-start)/.exec(url)
    if (m) {
      const fn = m[1]
      let body = {}
      try { body = JSON.parse(o && o.body) } catch (e) {}
      st.reqs.push({ fn, body })
      if (fn === 'ms-oauth-start') { st.stubs++; return Promise.resolve(resp({ ok: true, url: location.origin + '/profile?qa_stub=1' })) }
      const q = (st.queue[fn + ':' + (body.action || '')] && st.queue[fn + ':' + (body.action || '')].length) ? st.queue[fn + ':' + (body.action || '')] : st.queue[fn]
      if (q && q.length) { const r = q.shift(); return new Promise((res) => setTimeout(() => res(resp(r.json, r.status || 200)), r.delay || 80)) }
      return Promise.resolve(resp({ ok: false, code: 'qa_blocked', error: 'QA: no scripted response — real call blocked' }))
    }
    if (url.includes('/rest/v1/')) st.rest.push(url)
    if (st.failMatch && new RegExp(st.failMatch).test(url) && (!st.failMethod || ((o && o.method) || 'GET') === st.failMethod)) return Promise.resolve(resp({ message: 'qa-injected failure' }, 500))
    if (st.delayMatch && new RegExp(st.delayMatch).test(url) && (!st.delayMethod || ((o && o.method) || 'GET') === st.delayMethod)) return new Promise((res) => setTimeout(() => res(orig(u, o)), st.delayMs))
    return orig(u, o)
  }
})()`

export async function launch(role, width, { height = 1000, mobile = false } = {}) {
  const users = state().users
  mkdirSync(OUT, { recursive: true })
  const prof = `${OUT}/profile-${role}-${width}-${Date.now()}`
  const port = 9300 + Math.floor(Math.random() * 500)
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', `--window-size=${width},${height}`, 'about:blank',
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
  if (mobile) {
    await send('Emulation.setUserAgentOverride', { userAgent: UA_IPHONE })
    await send('Emulation.setTouchEmulationEnabled', { enabled: true })
  }
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: GUARD })
  const nav = async (url, wait = 3500) => { await send('Page.navigate', { url }); await sleep(wait) }
  const U = users[role]
  await nav((process.env.R82_BASE ?? 'https://app.banani-hr.com') + '/login')
  await ev(`(async()=>{const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
    const i=[...document.querySelectorAll('input')];set(i.find(x=>x.type==='email'||x.type==='text'),${JSON.stringify(U.email)});set(i.find(x=>x.type==='password'),${JSON.stringify(U.password)});
    document.querySelector('button[type=submit]').click();return 1})()`)
  await sleep(5000)
  const api = {
    ev, send, shot, nav, sleep, OUT,
    q: (fn, ...items) => ev(`(window.__r82.queue[${JSON.stringify(fn)}] ||= []).push(...${JSON.stringify(items)});1`),
    reqs: (fn) => ev(`JSON.stringify(window.__r82.reqs.filter(r=>!${JSON.stringify(fn ?? '')}||r.fn===${JSON.stringify(fn ?? '')}))`).then(JSON.parse),
    clearReqs: () => ev('window.__r82.reqs.length=0;1'),
    // survives navigations: runs on every NEW document after the guard (e.g. fail/delay the dashboard's first load)
    injectNext: (failMatch, delayMatch = null, delayMs = 0) => send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const s=window.__r82;s.failMatch=${JSON.stringify(failMatch)};s.delayMatch=${JSON.stringify(delayMatch)};s.delayMs=${delayMs}})()` }),
    inject: (failMatch, delayMatch = null, delayMs = 0) => ev(`(()=>{const s=window.__r82;s.failMatch=${JSON.stringify(failMatch)};s.delayMatch=${JSON.stringify(delayMatch)};s.delayMs=${delayMs};return 1})()`),
    closePopups: () => ev(`[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='סגור')?.click()`),
    hscroll: () => ev('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),
    count: (sel) => ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`),
    clickTid: (id, i = 0) => ev(`(()=>{const e=document.querySelectorAll('[data-testid="${id}"]')[${i}];if(!e)return false;e.click();return true})()`),
    text: (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`),
    clickText: (text, scope = 'document') => ev(`(()=>{const b=[...${scope}.querySelectorAll('button')].find(x=>x.innerText.trim()===${JSON.stringify(text)});if(!b)return false;b.click();return true})()`),
    wait: async (expr, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr) === true) return true; await sleep(250) } return false },
    setInput: (sel, v) => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const p=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(el,${JSON.stringify(v)});el.dispatchEvent(new Event('input',{bubbles:true}));return true})()`),
    key: (k) => send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k }).then(() => send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k })),
    close: () => { try { ws.close() } catch { /* */ } chrome.kill() },
  }
  return api
}
