// Repair 83 QA helpers: throwaway [TEST-R83] users / clients / deals only. Never prints keys.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { svc, anon, sql, check, summary, env, URL_ } from '../r76/lib.mjs'
export { svc, anon, sql, check, summary, env, URL_ }
export const TAG = '[TEST-R83]'
export const STATE = process.env.TEMP + '/r83-state.json'
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {})
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s))
