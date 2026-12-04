// Repair 44 QA driver: headless Chrome over raw CDP, throwaway profile, [TEST-R44] users only.
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
const users = JSON.parse(readFileSync(new URL('./.users.json', import.meta.url), 'utf8'))
const role = process.argv[2] || 'admin'
const width = Number(process.argv[3] || 1440)
const scenario = process.argv[4] || 'main'
const OUT = 'C:/Users/Oren/AppData/Local/Temp/claude/s/479811243203/scratchpad/qa44'
mkdirSync(OUT, { recursive: true })
const prof = `${OUT}/profile-${role}-${width}`
try { rmSync(prof, { recursive: true, force: true }) } catch {}
const port = 9300 + Math.floor(Math.random() * 500)
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', `--window-size=${width},900`, 'about:blank',
], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let list
for (let i = 0; i < 40; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (list.length) break } catch {} await sleep(300) }
const page = list.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = new Map()
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id) } }
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) return 'EXC ' + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value }
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64')); console.log('shot', name) }
await send('Page.enable'); await send('Runtime.enable')
await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(3500) }
const U = users[role]
await nav('https://app.banani-hr.com/login')
await ev(`(async()=>{const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
 const i=[...document.querySelectorAll('input')];set(i.find(x=>x.type==='email'||x.type==='text'),${JSON.stringify(U.email)});set(i.find(x=>x.type==='password'),${JSON.stringify(U.password)});
 document.querySelector('button[type=submit]').click();return 1})()`)
await sleep(4000)
console.log('after login url', await ev('location.pathname'))
await sleep(1500)
await ev(`[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='סגור')?.click()`)
await nav('https://app.banani-hr.com/billing-reports')
await ev(`[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='סגור')?.click()`)
await sleep(500)
const hscroll = () => ev('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
// capture window.open output
await ev(`window.__html=null;window.open=function(){return {document:{write:h=>{window.__html=h},close(){}}}};1`)
// filter rows: search for TEST-R44 via the search input
await ev(`(()=>{const s=document.querySelector('input[placeholder*="חפש"]')||document.querySelector('input[type=search]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(s,'TEST-R44');s.dispatchEvent(new Event('input',{bubbles:true}));return !!s})()`)
await sleep(1500)
console.log('rows', await ev(`document.querySelectorAll('tbody tr').length`), 'no-hscroll', await hscroll())
await shot(`list-${role}-${width}`)
const checks = async () => ev(`[...document.querySelectorAll('tbody tr')].map(tr=>({t:tr.innerText.replace(/\\s+/g,' ').slice(0,90),cb:!!tr.querySelector('[role=checkbox]')}))`)
const rows = await checks(); console.log(JSON.stringify(rows, null, 1))
const toggle = (pred) => ev(`(()=>{const trs=[...document.querySelectorAll('tbody tr')].filter(tr=>${pred});trs.forEach(tr=>tr.querySelector('td input[type=checkbox]').click());return trs.length})()`)
const clear = () => ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.innerText.includes('נקה בחירה'));b&&b.click();return !!b})()`)
const run = async (name, pred) => {
  await clear(); await sleep(300)
  const n = await toggle(pred); await sleep(500)
  const btn = await ev(`(()=>{const b=document.querySelector('[data-testid=billing-report-btn]');return b?{dis:b.disabled,txt:b.innerText.trim(),title:b.title}:null})()`)
  const bar = await ev(`document.querySelector('.bg-purple-50.border-purple-200')?.innerText.replace(/\\s+/g,' ')`)
  console.log(name, 'selected', n, JSON.stringify(btn), '|', bar)
  if (btn && !btn.dis) {
    await ev(`window.__html=null;document.querySelector('[data-testid=billing-report-btn]').click();1`)
    await sleep(2500)
    const html = await ev('window.__html')
    const err = await ev(`document.querySelector('[data-testid=billing-report-error]')?.innerText||null`)
    console.log(name, 'html', html ? html.length : null, 'err', err)
    if (html) writeFileSync(`${OUT}/${name}.html`, html)
  }
}
if (scenario === 'main') {
  await run('single-giyus-split70', `tr.innerText.includes('70%')`)
  await run('advance-and-70', `tr.innerText.includes('מועמד ראשון') && (tr.innerText.includes('מקדמה')||tr.innerText.includes('70%'))`)
  await run('single-nodata', `tr.innerText.includes('מועמד שני')`)
  await run('mixed-giyus-hadracha', `tr.innerText.includes('לקוח א')`)
  await run('two-clients', `true`)
  await run('single-30', `tr.innerText.includes('30%')`)
  await shot(`bar-${role}-${width}`)
} else if (scenario === 'fail') {
  // simulate a failing deal fetch: break fetch for /rest/v1/transactions?id=in
  await ev(`(()=>{const f=window.fetch;window.fetch=function(u,o){if(String(u).includes('/rest/v1/transactions')&&String(u).includes('id=in'))return Promise.resolve(new Response('{"message":"x"}',{status:500,headers:{'content-type':'application/json'}}));return f.apply(this,arguments)};return 1})()`)
  await run('fail-case', `tr.innerText.includes('מועמד שני')`)
  await shot(`fail-${role}-${width}`)
}
ws.close(); chrome.kill()
