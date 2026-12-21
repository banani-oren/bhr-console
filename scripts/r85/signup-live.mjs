// Repair 85b live check: from the LIVE login page (logged out), take the Supabase URL + public key from the shipped bundle,
// exactly as an outsider would, and try to create a login (password sign-up asking for admin, and e-mail OTP with create_user).
// Both must be refused; no auth user may appear. [TEST-R85B] e-mail on example.com only.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { sql } from './lib.mjs'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const OUT = process.env.TEMP.split(String.fromCharCode(92)).join('/') + '/r85-qa'; mkdirSync(OUT, { recursive: true })
const port = 9900 + Math.floor(Math.random() * 90)
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${OUT}/profile-signup-${Date.now()}`, '--no-first-run', '--lang=he-IL', 'about:blank'], { stdio: 'ignore' })
let list; for (let i = 0; i < 40; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (list.length) break } catch { /* */ } await sleep(300) }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id) } }
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result.exceptionDetails ? 'EXC ' + JSON.stringify(r.result.exceptionDetails) : r.result.result.value }
let pass = 0, fail = 0; const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : ' ' + d}`) }
await send('Page.enable'); await send('Page.navigate', { url: 'https://app.banani-hr.com/login' }); await sleep(6000)
const page = await ev(`JSON.stringify({ path: location.pathname, signupUi: /הרשמ|sign ?up|צור חשבון|create account/i.test(document.body.innerText), hasLogin: !!document.querySelector('input[type=password]') })`)
const pg = JSON.parse(page)
ok('live /login loads (logged out)', pg.path === '/login' && pg.hasLogin, page)
ok('no sign-up link or form on the login page', !pg.signupUi, page)
const r = JSON.parse(await ev(`(async () => {
  const srcs = [...document.scripts].map(s => s.src).filter(Boolean)
  let url = null, key = null
  for (const s of srcs) { const t = await (await fetch(s)).text(); url ||= (t.match(/https:[/][/][a-z0-9]+[.]supabase[.]co/) || [])[0]; key ||= (t.match(/eyJ[A-Za-z0-9_-]+[.]eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+/) || [])[0] }
  const h = { apikey: key, 'Content-Type': 'application/json' }
  const a = await fetch(url + '/auth/v1/signup', { method: 'POST', headers: h, body: JSON.stringify({ email: 'test-r85b-signup@example.com', password: 'R85b-' + Math.random().toString(36).slice(2) + 'X9!', data: { role: 'admin', full_name: '[TEST-R85B] signup' } }) })
  const b = await fetch(url + '/auth/v1/otp', { method: 'POST', headers: h, body: JSON.stringify({ email: 'test-r85b-otp@example.com', create_user: true }) })
  return JSON.stringify({ found: !!url && !!key, signup: { status: a.status, body: (await a.text()).slice(0, 200) }, otp: { status: b.status, body: (await b.text()).slice(0, 200) } })
})()`))
ok('Supabase URL + public key found in the live bundle (what an outsider has)', r.found)
ok('password sign-up asking for admin → refused (signup_disabled)', r.signup.status >= 400 && /signup_disabled|Signups not allowed/i.test(r.signup.body), JSON.stringify(r.signup))
ok('e-mail OTP with create_user → refused', r.otp.status >= 400 && /signup|not allowed/i.test(r.otp.body), JSON.stringify(r.otp))
console.log('   sign-up answer:', r.signup.status, r.signup.body.slice(0, 120)); console.log('   OTP answer:', r.otp.status, r.otp.body.slice(0, 120))
const n = (await sql(`select count(*)::int n from auth.users where email like 'test-r85b-%'`)).body[0].n
ok('DB: no auth user was created', n === 0, String(n))
const s = (await sql(`select count(*)::int n from profiles where status='active' and role='admin'`)).body[0].n
ok('DB: active admins unchanged (2)', s === 2, String(s))
ws.close(); chrome.kill()
console.log(`\n${pass} passed, ${fail} failed`)
