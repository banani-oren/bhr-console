// Repair 82 QA helpers: throwaway [TEST-R82] users / rows only. Never prints keys or payslip content.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { svc, sql, check, summary, env, URL_ } from '../r76/lib.mjs'
export { svc, sql, check, summary, env, URL_ }
export const TAG = '[TEST-R82]'
export const STATE = process.env.TEMP + '/r82-state.json'
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {})
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s))
