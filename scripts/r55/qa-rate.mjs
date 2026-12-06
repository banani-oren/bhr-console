// Repair 55 QA — rate limit of the DEPLOYED attendance-fill: 30 calls/min per token, 60/min per IP (minute windows).
import { randomBytes, createHash } from 'node:crypto'
import { state, signIn, check, done, env, URL_ } from './lib.mjs'
const s = state()
const FN = `${URL_}/functions/v1/attendance-fill`
const call = (action, token) => fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', apikey: env.VITE_SUPABASE_ANON_KEY }, body: JSON.stringify({ action, token }) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null) }))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const alignMinute = async () => { const sec = new Date().getUTCSeconds(); if (sec > 40) await sleep((61 - sec) * 1000) }
const admin = await signIn('admin')
const tok = randomBytes(32).toString('base64url')
const r = await admin.client.rpc('create_attendance_fill_link', { p_profile_id: s.users.N.id, p_month: '2026-11-01', p_token_hash: createHash('sha256').update(tok).digest('hex') })
if (r.error) throw new Error(r.error.message)

await alignMinute()
const res = []
for (let i = 0; i < 32; i++) res.push(await call('load', tok))
const firstBlocked = res.findIndex((x) => x.status === 429)
check('per token: calls 1–30 pass, call 31 → 429', res.slice(0, 30).every((x) => x.j?.ok === true) && firstBlocked === 30, res.map((x) => x.status).join(','))
check('429 message in Hebrew', res[30]?.j?.error === 'יותר מדי בקשות — נסה שוב בעוד דקה', res[30]?.j)

await sleep((61 - new Date().getUTCSeconds()) * 1000) // next minute window
const ip = []
for (let i = 0; i < 62; i++) ip.push(await call('load', randomBytes(32).toString('base64url')))
const ipBlocked = ip.findIndex((x) => x.status === 429)
check('per IP: 60 wrong-token calls answered generically, call 61 → 429', ip.slice(0, 60).every((x) => x.j?.code === 'invalid') && ipBlocked === 60, ip.map((x) => x.status).join(','))
await sleep((61 - new Date().getUTCSeconds()) * 1000)
const after = await call('load', tok)
check('next minute: the link works again', after.j?.ok === true, after.j)
done()
