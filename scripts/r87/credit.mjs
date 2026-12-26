// Repair 87: one minimal Claude call — does the API account have credit? Also: is the local key the deployed secret (sha256 digests only)?
import { createHash } from 'node:crypto'
import { env } from './lib.mjs'
const s = await (await fetch('https://api.supabase.com/v1/projects/szunbwkmldepkwpxojma/secrets', { headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}` } })).json()
const v = s.find((x) => x.name === 'ANTHROPIC_API_KEY')?.value
console.log('edge secret exists:', !!v, '· same key as local:', v === createHash('sha256').update(env.ANTHROPIC_API_KEY).digest('hex'))
console.log('secret names:', s.map((x) => x.name).join(' '))
const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 16, messages: [{ role: 'user', content: 'Say ok' }] }) })
const j = await r.json(); console.log(new Date().toISOString(), r.status, j.error?.message ?? `ok stop=${j.stop_reason}`)
