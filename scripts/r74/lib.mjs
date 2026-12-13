// Shared helpers for the Repair 74 scripts. Throwaway [TEST-R74] data only (except apply-d5.mjs). Never prints keys.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { env, REF, sql } from '../paperless-probe/_env.mjs'
export { env, REF, sql }
export const URL_ = `https://${REF}.supabase.co`
export const STATE = process.env.TEMP + '/r74-state.json'
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {})
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s))
export const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
export const anon = () => createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
export const TAG = '[TEST-R74]'
let fails = 0, passes = 0
export const check = (name, ok, extra = '') => {
  if (ok) passes++; else fails++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
export const summary = () => { console.log(`\n${passes} passed, ${fails} failed`); if (fails) process.exitCode = 1 }
