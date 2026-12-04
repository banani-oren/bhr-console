// Shared helpers for Repair 42 probes. Never print the API key.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const env = Object.fromEntries(
  readFileSync(resolve(root, '.env.local'), 'utf8').split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]),
)
export const KEY = env.PAPERLESS_API_KEY
export const REF = 'szunbwkmldepkwpxojma'
export const mask = (s) => (typeof s === 'string' && KEY ? s.split(KEY).join('***KEY***') : s)
export async function mgmt(path, init = {}) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  })
  const t = await r.text()
  let j; try { j = JSON.parse(t) } catch { j = t }
  return { status: r.status, body: j }
}
export const sql = (query) => mgmt('/database/query', { method: 'POST', body: JSON.stringify({ query }) })
