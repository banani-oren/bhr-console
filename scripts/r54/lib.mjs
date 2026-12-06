// Shared helpers for the Repair 54 QA scripts. Throwaway [TEST-R54] accounts + data only. Never prints keys.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { env, REF, sql, mgmt } from '../paperless-probe/_env.mjs'
export { env, REF, sql, mgmt }
export const URL_ = `https://${REF}.supabase.co`
export const STATE = (process.env.TEMP ?? '.') + '/r54-state.json'
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {})
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s))
export const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
export const anon = () => createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
export async function signIn(role) {
  const u = state().users[role]
  const c = anon()
  const { data, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password })
  if (error) throw new Error('signIn ' + role + ': ' + error.message)
  return { client: c, token: data.session.access_token, refresh: data.session.refresh_token, id: u.id }
}
export const TAG = '[TEST-R54]'
export const todayJ = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
let fails = 0
export const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  → ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))}`) }
export const done = () => { console.log(fails ? `\n${fails} FAILED` : '\nALL PASS'); process.exitCode = fails ? 1 : 0 }
export const fn = async (name, token, body) => {
  const r = await fetch(`${URL_}/functions/v1/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: env.VITE_SUPABASE_ANON_KEY, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const text = await r.text(); let json = null; try { json = JSON.parse(text) } catch { /* */ }
  return { status: r.status, json, text }
}
