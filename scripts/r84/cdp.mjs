// Repair 84: copy of r83/cdp.mjs; the only write that passes is a hours_log insert/update whose body carries [TEST-R84].
// r84_fail_save = '1' → that save answers 500 (error state); r84_delay_save = ms → the save is delayed (loading state).
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { state } from './lib.mjs'

const BS = String.fromCharCode(92)
export const OUT = 'scripts/r84/out'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const BASE = process.env.R70_BASE ?? 'https://app.banani-hr.com'

const GUARD = `(() => {
  const orig = window.fetch.bind(window)
  const ls = (k) => { try { return localStorage.getItem(k) } catch (e) { return null } }
  const st = window.__r62 = { blocked: [], writes: [] }
  const resp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  window.fetch = function (u, o) {
    const url = String((u && u.url) || u)
    const method = String((o && o.method) || (u && u.method) || 'GET').toUpperCase()
    const body = String((o && o.body) || '')
    // NO edge function is ever reached (no Paperless, no e-mail)
    if (url.includes('/functions/v1/')) { st.blocked.push({ url, method }); return Promise.resolve(resp({ ok: false, error: 'QA: blocked' }, 403)) }
    const m = /\\/rest\\/v1\\/(rpc\\/)?([a-z_]+)/.exec(url)
    const name = m && m[2]
    if (name && method !== 'GET' && method !== 'HEAD') {
      // the ONLY write allowed: a [TEST-R84] hours row
      // read-only RPCs the hours page calls via POST pass untouched
      if (m[1] && ['my_time_log_clients', 'search_clients_for_picker', 'list_profiles_for_attendance'].includes(name)) return orig(u, o)
      const okWrite = name === 'hours_log' && (method === 'POST' || method === 'PATCH') && body.includes('[TEST-R84]')
      if (!okWrite) { st.blocked.push({ url, method }); return Promise.resolve(resp({ message: 'QA: write blocked' }, 403)) }
      st.writes.push({ table: name, method })
      if (ls('r84_fail_save')) return Promise.resolve(resp({ message: 'QA forced save failure' }, 500))
      if (Number(ls('r84_delay_save') || 0)) return new Promise((res) => setTimeout(() => res(orig(u, o)), Number(ls('r84_delay_save'))))
    }
    return orig(u, o)
  }
})()`

export async function launch(role, width, opts = {}) {
  const users = state().users
  mkdirSync(OUT, { recursive: true })
  const tmp = process.env.TEMP.split(BS).join('/')
  // Repair 66: opts.profile = a persistent (warm) profile dir — the no-flash proof reuses it across deploys
  const prof = opts.profile ?? `${tmp}/r84-qa-profile-${role}-${width}-${Date.now()}`
  const port = 9300 + Math.floor(Math.random() * 500)
  const height = opts.height ?? 1000
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', `--lang=${opts.lang ?? 'en-US'}`, `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore' })
  let list
  for (let i = 0; i < 40; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (list.length) break } catch { /* wait */ } await sleep(300) }
  const page = list.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0; const pend = new Map()
  const listeners = [] // Repair 66: CDP events (Network.*, Page.screencastFrame)
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id) } else if (d.method) for (const f of listeners) f(d) }
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) return 'EXC ' + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text)
    return r.result.result.value
  }
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64')); console.log('   shot', name) }
  await send('Page.enable'); await send('Runtime.enable'); await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !!opts.mobile })
  if (opts.mobile) {
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' })
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  }
  await send('Page.addScriptToEvaluateOnNewDocument', { source: GUARD })
  const nav = async (url, wait = 3500) => { await send('Page.navigate', { url: url.startsWith('http') ? url : BASE + url }); await sleep(wait) }
  const U = users[role]
  if (!opts.noLogin) {
  await nav('/login')
  await ev(`(async()=>{const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
    const i=[...document.querySelectorAll('input')];set(i.find(x=>x.type==='email'||x.type==='text'),${JSON.stringify(U.email)});set(i.find(x=>x.type==='password'),${JSON.stringify(U.password)});
    document.querySelector('button[type=submit]').click();return 1})()`)
  await sleep(4500)
  }
  const api = {
    ev, send, shot, nav, sleep, on: (f) => listeners.push(f),
    guard: () => ev('JSON.stringify(window.__r62)').then(JSON.parse),
    hscroll: () => ev('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),
    count: (sel) => ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`),
    tidText: (id) => ev(`document.querySelector('[data-testid="${id}"]')?.innerText ?? null`),
    clickTid: (id, i = 0) => ev(`(()=>{const e=document.querySelectorAll('[data-testid="${id}"]')[${i}];if(!e)return false;e.click();return true})()`),
    text: (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`),
    clickText: (text, scope = 'document') => ev(`(()=>{const b=[...${scope}.querySelectorAll('button')].find(x=>x.innerText.trim()===${JSON.stringify(text)});if(!b)return false;b.click();return true})()`),
    wait: async (expr, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr) === true) return true; await sleep(250) } return false },
    setInput: (sel, v) => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const p=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(el,${JSON.stringify(v)});el.dispatchEvent(new Event('input',{bubbles:true}));return true})()`),
    closePopups: () => ev(`(()=>{const d=[...document.querySelectorAll('[role=dialog]')].find(x=>x.innerText.includes('טרם נשלחו'));if(!d)return false;[...d.querySelectorAll('button')].find(b=>b.innerText.trim()==='סגור')?.click();return true})()`),
    escape: async () => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(400) },
    close: () => { try { ws.close() } catch { /* */ } chrome.kill() },
  }
  return api
}
