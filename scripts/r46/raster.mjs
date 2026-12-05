// Repair 46 QA — rasterize a PDF to PNG: pdfjs-dist (node_modules) in headless Chrome. node raster.mjs in.pdf out.png [pageCount]
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const [pdf, out] = process.argv.slice(2)
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const page = `<!doctype html><meta charset=utf-8><body style="margin:0;background:#888"><div id=o></div><script type=module>
import * as pdfjs from '/pdf.mjs'; pdfjs.GlobalWorkerOptions.workerSrc='/pdf.worker.mjs';
const d = await pdfjs.getDocument('/doc.pdf').promise;
for (let i=1;i<=d.numPages;i++){const p=await d.getPage(i);const v=p.getViewport({scale:1.5});const c=document.createElement('canvas');c.width=v.width;c.height=v.height;c.style.display='block';c.style.marginBottom='4px';document.getElementById('o').append(c);await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise}
document.title='done'</script>`
const srv = createServer((req, res) => {
  const u = req.url.split('?')[0]
  const send = (b, t) => { res.writeHead(200, { 'Content-Type': t }); res.end(b) }
  if (u === '/') return send(page, 'text/html')
  if (u === '/pdf.mjs') return send(readFileSync('node_modules/pdfjs-dist/build/pdf.mjs'), 'text/javascript')
  if (u === '/pdf.worker.mjs') return send(readFileSync('node_modules/pdfjs-dist/build/pdf.worker.mjs'), 'text/javascript')
  if (u === '/doc.pdf') return send(readFileSync(pdf), 'application/pdf')
  res.writeHead(404); res.end()
}).listen(0)
const port = srv.address().port
const { spawn } = await import('node:child_process')
const { writeFileSync } = await import('node:fs')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const dbg = 9700 + Math.floor(Math.random() * 200)
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + dbg, '--user-data-dir=' + process.env.TEMP + '/r46-chrome-prof-' + dbg, '--no-first-run', '--window-size=1300,1000', 'about:blank'], { stdio: 'ignore' })
try {
  let list
  for (let i = 0; i < 40; i++) { try { list = await (await fetch('http://127.0.0.1:' + dbg + '/json')).json(); if (list.length) break } catch {} await sleep(300) }
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0; const pend = new Map()
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id) } }
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
  await send('Page.enable')
  await send('Page.navigate', { url: 'http://127.0.0.1:' + port + '/' })
  let ok = false
  for (let i = 0; i < 60; i++) { await sleep(500); const r = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }); if (r.result.result.value === 'done') { ok = true; break } }
  if (!ok) throw new Error('render timeout')
  const m = await send('Runtime.evaluate', { expression: 'JSON.stringify([document.body.scrollWidth, document.body.scrollHeight])', returnByValue: true })
  const [w, h] = JSON.parse(m.result.result.value)
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } })
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
  console.log('wrote', out, w, h)
} finally { chrome.kill(); srv.close() }
