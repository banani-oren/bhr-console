// Shared helpers for the Repair 52 QA scripts. Throwaway [TEST-R52] accounts + data only. Never prints keys.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { env, REF, sql } from '../paperless-probe/_env.mjs'
export { env, REF, sql }
export const URL_ = `https://${REF}.supabase.co`
export const STATE = (process.env.TEMP ?? '.') + '/r52-state.json'
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {})
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s))
export const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
export const anon = () => createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
export async function signIn(role) {
  const u = state().users[role]
  const c = anon()
  const { data, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password })
  if (error) throw new Error('signIn ' + role + ': ' + error.message)
  return { client: c, token: data.session.access_token, id: u.id }
}
export const TAG = '[TEST-R52]'
export const todayJ = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
/** Israel wall clock → ISO (Nov–Mar = UTC+2) */
export const at = (date, hhmm) => { const [h, m] = hhmm.split(':').map(Number); return new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h - (date.slice(5, 7) >= '04' && date.slice(5, 7) <= '10' ? 3 : 2), m)).toISOString() }
let fails = 0
export const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  → ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))}`) }
export const done = () => { console.log(fails ? `\n${fails} FAILED` : '\nALL PASS'); process.exitCode = fails ? 1 : 0 }
