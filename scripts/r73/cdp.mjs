// Repair 73: copy of r70/cdp.mjs (+ the 'feedback' action is mocked: r73_feedback = '1' → {updated:1, ingested:1}). Repair 70: copy of r69/cdp.mjs — invoice-mail-search is NEVER reached: every action gets a mocked answer (r70_* localStorage
// hooks) and the request body is recorded in window.__r62.im; the delay hook also covers invoice_* GETs.
// Repair 69: copy of r68/cdp.mjs (same guard; + expense_recon_* / paperless_expenses / supplier_aliases writes allowed for [TEST-R69] QA).
// Repair 68: copy of r67/cdp.mjs — the guard also lets through rpc/finance_* (the TEST assignment) and functions/v1/finance-sync
// (as the TEST admin it can only answer needs_consent: that user has no Microsoft connection); the delay hook also covers finance_*.
// Headless Chrome over raw CDP, throwaway profile, [TEST-R66] users only (Repair 64 QA: + r66_empty = that table's GET answers []; Repair 63 QA; copy of r62/cdp.mjs, pattern of r57/cdp.mjs).
// SAFETY: the page's fetch is wrapped BEFORE the app loads:
//   • any write (POST/PATCH/PUT/DELETE) to /rest/v1/ outside the cashflow_* tables → blocked (recorded, answered 403)
//   • any /functions/v1/ call → blocked (no Paperless, no e-mail can be triggered)
//   (auth endpoints and GETs pass through; the TEST admin sees real rows read-only.)
// Test hooks (read from localStorage at every page load): r62_fail = 'cashflow_expenses' → that table's GET answers 500
// (error state); r62_delay = ms → every cashflow GET is delayed (loading state).
// Repair 66: r66_inject = JSON { table: [rows] } → appended to that table's array GETs (synthetic [TEST-R66] cases).
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { state } from '../r70/lib.mjs'

const BS = String.fromCharCode(92)
export const OUT = 'scripts/r73/out'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const BASE = process.env.R70_BASE ?? 'https://app.banani-hr.com'

const GUARD = `(() => {
  const orig = window.fetch.bind(window)
  const ls = (k) => { try { return localStorage.getItem(k) } catch (e) { return null } }
  const st = window.__r62 = { blocked: [], writes: [], failTable: ls('r66_fail'), emptyTable: ls('r66_empty'), delay: Number(ls('r66_delay') || 0), inject: (() => { try { return JSON.parse(ls('r66_inject') || 'null') } catch (e) { return null } })() }
  const resp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  // Repair 69: keep the last downloaded blob + file name (the "סיכום לעידית" PDF) for the QA to read
  const oc = URL.createObjectURL.bind(URL)
  URL.createObjectURL = (b) => { st.lastBlob = b; return oc(b) }
  const ac = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { if (this.download) { st.lastDownload = this.download; return } return ac.call(this) }
  window.fetch = function (u, o) {
    const url = String((u && u.url) || u)
    const method = String((o && o.method) || (u && u.method) || 'GET').toUpperCase()
    // Repair 69: paperless-expenses is NEVER reached — r69_sync = 'busy' | 'ok' returns a mocked answer (default: blocked)
    if (url.includes('/functions/v1/paperless-expenses')) {
      st.blocked.push({ url, method }); const mode = ls('r69_sync')
      if (mode === 'busy') return Promise.resolve(resp({ ok: false, code: 'busy', error: 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות' }))
      if (mode === 'ok') return Promise.resolve(resp({ ok: true, status: 'ok', fetched: 4, inserted: 0, updated: 4, removed: 0 }))
      return Promise.resolve(resp({ ok: false, error: 'QA: blocked' }, 403))
    }
    if (url.includes('/functions/v1/invoice-mail-search')) {
      const body = (() => { try { return JSON.parse(String((o && o.body) || '{}')) } catch (e) { return {} } })()
      ;(st.im = st.im || []).push(body)
      const a = body.action, fail = ls('r70_fail')
      if (fail && fail === a) return Promise.resolve(resp({ ok: false, code: 'reconnect', error: 'החיבור למיקרוסופט פג — חבר מחדש' }))
      if (a === 'search') return Promise.resolve(resp({ ok: true, partial: false, summary: { month: body.month, searched: 5, missing: { count: 5, amount: 224196 }, found: { count: 2, amount: 49596 }, forwarded: { count: 1, amount: 20700 }, notFound: { count: 2, amount: 156900 }, vatAtRisk: 34199, vatNotFound: 23934, vatAfterForward: 31041 } }))
      if (a === 'forward') return Promise.resolve(resp({ ok: true, sent: (body.movement_ids || []).length, failed: 0 }))
      if (a === 'send_missing') return Promise.resolve(resp(ls('r70_queue') ? { ok: true, queued: true, send_after: '2026-12-13T07:00:00Z', lines: 2 } : { ok: true, sent: true, lines: 2 }))
      if (a === 'find_idit') return Promise.resolve(resp({ ok: true, candidates: ls('r70_noidit') ? [] : [{ email: 'idit@example.test', name: 'עידית (QA)', count: 3, last: '2025-03-05' }] }))
      if (a === 'set_idit') return Promise.resolve(resp({ ok: true }))
      if (a === 'feedback') return Promise.resolve(resp(ls('r73_feedback') ? { ok: true, pending: 0, updated: 1, ingested: 1, results: [] } : { ok: true, pending: 1, updated: 0, ingested: 0, results: [] }))
      if (a === 'draft_idit') return Promise.resolve(resp({ ok: true, drafted: true, web_link: 'https://outlook.office365.com/owa/?ItemID=qa-draft', missing_kartesset: [] }))
      return Promise.resolve(resp({ ok: false, error: 'QA: blocked' }, 403))
    }
    if (url.includes('/functions/v1/') && !url.includes('/functions/v1/finance-sync')) { st.blocked.push({ url, method }); return Promise.resolve(resp({ ok: false, error: 'QA: blocked' }, 403)) }
    const m = /\\/rest\\/v1\\/(rpc\\/)?([a-z_]+)/.exec(url)
    const rest = m && [m[0], m[2]] // rpc/<fn> is judged by the function name (cashflow_apply_scenario passes)
    if (rest && rest[1] === 'get_my_mail_connection') return orig(u, o) // Repair 68: read-only status RPC (POST)
    if (rest && method !== 'GET' && method !== 'HEAD' && !rest[1].startsWith('cashflow_') && !rest[1].startsWith('finance_') && !rest[1].startsWith('expense_recon') && rest[1] !== 'paperless_expenses' && rest[1] !== 'supplier_aliases') {
      st.blocked.push({ url, method }); return Promise.resolve(resp({ message: 'QA: write blocked' }, 403))
    }
    if (rest && method !== 'GET') st.writes.push({ table: rest[1], method })
    if (rest && method === 'GET' && st.emptyTable && rest[1] === st.emptyTable) return Promise.resolve(resp([]))
    if (rest && method === 'GET' && st.failTable && rest[1] === st.failTable) return Promise.resolve(resp({ message: 'QA forced failure' }, 500))
    if (rest && method === 'GET' && Number(ls('r70_delay') || 0) && rest[1].startsWith('invoice_')) return new Promise((res) => setTimeout(() => res(orig(u, o)), Number(ls('r70_delay'))))
    if (rest && method === 'GET' && st.delay && (rest[1].startsWith('cashflow_') || rest[1].startsWith('finance_') || rest[1].startsWith('invoice_'))) return new Promise((res) => setTimeout(() => res(orig(u, o)), st.delay))
    // Repair 66: synthetic [TEST-R66] rows appended to array GET responses (client-side only — nothing is written)
    if (rest && method === 'GET' && st.inject && st.inject[rest[1]] && !/[?&]id=eq\./.test(url)) {
      return orig(u, o).then(async (r) => {
        const body = await r.clone().json().catch(() => null)
        if (!Array.isArray(body)) return r
        return new Response(JSON.stringify(body.concat(st.inject[rest[1]])), { status: r.status, headers: r.headers })
      })
    }
    return orig(u, o)
  }
})()`

export async function launch(role, width, opts = {}) {
  const users = state().users
  mkdirSync(OUT, { recursive: true })
  const tmp = process.env.TEMP.split(BS).join('/')
  // Repair 66: opts.profile = a persistent (warm) profile dir — the no-flash proof reuses it across deploys
  const prof = opts.profile ?? `${tmp}/r73-qa-profile-${role}-${width}-${Date.now()}`
  const port = 9300 + Math.floor(Math.random() * 500)
  const height = opts.height ?? 1000
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', `--window-size=${width},${height}`, 'about:blank',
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
