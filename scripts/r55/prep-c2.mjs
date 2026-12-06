// Repair 55 QA — admin sends R's November and October for approval ("שלח לעובד/ת לתיקון ואישור", the RPC) → R's banner.
import { signIn, state } from './lib.mjs'
const s = state(); const admin = await signIn('admin')
for (const m of ['2026-11-01', '2026-10-01']) {
  const r = await admin.client.rpc('request_attendance_approval', { p_profile_id: s.users.R.id, p_month: m })
  console.log('request', m, r.error?.message ?? 'ok')
}
