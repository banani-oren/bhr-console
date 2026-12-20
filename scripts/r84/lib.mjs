// Repair 84 QA helpers: throwaway [TEST-R84] user / client / hours rows only. Never prints keys.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { svc, sql, check, summary } from '../r76/lib.mjs'
export { svc, sql, check, summary }
export const TAG = '[TEST-R84]'
export const STATE = process.env.TEMP + '/r84-state.json'
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {})
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s))
