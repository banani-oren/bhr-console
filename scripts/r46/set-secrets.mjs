// Repair 46 — copy MS_* from .env.local to Supabase secrets + generate TOKEN_ENC_KEY (only if missing). Never prints values.
import { randomBytes } from 'node:crypto'
import { env, mgmt } from '../paperless-probe/_env.mjs'
const list = await mgmt('/secrets')
const have = new Set((list.body ?? []).map((s) => s.name))
const out = []
for (const k of ['MS_TENANT_ID', 'MS_CLIENT_ID', 'MS_CLIENT_SECRET']) {
  if (!env[k]) { console.log('MISSING', k); process.exit(1) }
  out.push({ name: k, value: env[k] })
}
if (!have.has('TOKEN_ENC_KEY')) out.push({ name: 'TOKEN_ENC_KEY', value: randomBytes(32).toString('base64') })
const r = await mgmt('/secrets', { method: 'POST', body: JSON.stringify(out) })
console.log('set', out.map((o) => o.name).join(','), '→', r.status)
const after = await mgmt('/secrets')
console.log('names now:', (after.body ?? []).map((s) => s.name).join(','))
