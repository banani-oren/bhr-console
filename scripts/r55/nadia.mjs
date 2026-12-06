// Repair 55 Part E (Oren, 2026-12-06) — the REAL fill link for נדיה צימרמן (deactivated), November 2026.
// Created through create_attendance_fill_link under the throwaway [TEST-R55] admin's JWT (no real account is ever
// authenticated by QA): it also creates her November request (none existed). Sends NOTHING. Prints the URL once.
import { randomBytes, createHash } from 'node:crypto'
import { signIn, sql } from './lib.mjs'
const NADIA = 'e9df547c-b37e-44e9-a660-4ac5fe8b7661'
const admin = await signIn('admin')
const token = randomBytes(32).toString('base64url')
const r = await admin.client.rpc('create_attendance_fill_link', { p_profile_id: NADIA, p_month: '2026-11-01', p_token_hash: createHash('sha256').update(token).digest('hex') })
if (r.error) throw new Error(r.error.message)
console.log('URL', `https://app.banani-hr.com/fill/${token}`)
console.log('expires', r.data.expires_at)
const chk = await sql(`select public.bhr_attendance_month_check('${NADIA}', '2026-11-01') c`)
console.log('check', JSON.stringify(chk.body[0].c))
const ap = await sql(`select status, requested_at from attendance_month_approvals where profile_id='${NADIA}' and month='2026-11-01'`)
console.log('approval', JSON.stringify(ap.body))
