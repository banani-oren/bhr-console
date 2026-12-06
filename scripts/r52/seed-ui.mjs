// node scripts/r52/seed-ui.mjs — November 2026 for the [TEST-R52] UI recruiter, mirroring Oren's screenshot:
// every workday reported EXCEPT 15/11 (Sun) and 19/11 (Thu); 02/11 has two pairs; 10/11 has an open check-in;
// a Saturday entry on 07/11. Service role (RLS bypassed — seeding only). Also wipes her previous R52 rows.
import { svc, state, at } from './lib.mjs'
const s = state()
const pid = s.users.ui.id
await svc.from('attendance_month_approvals').delete().eq('profile_id', pid)
await svc.from('attendance_absences').delete().eq('profile_id', pid)
await svc.from('attendance_log').delete().eq('profile_id', pid)
const rows = []
const pair = (d, a, b, note) => { rows.push({ profile_id: pid, action: 'check_in', logged_at: at(d, a) }, { profile_id: pid, action: 'check_out', logged_at: at(d, b), notes: note ?? null }) }
for (let day = 1; day <= 30; day++) {
  const d = `2026-11-${String(day).padStart(2, '0')}`
  const dow = new Date(d + 'T12:00:00Z').getUTCDay()
  if (dow >= 5) continue
  if (d === '2026-11-15' || d === '2026-11-19') continue
  if (d === '2026-11-02') { pair(d, '08:30', '12:00', 'פגישות בוקר'); pair(d, '13:00', '17:45', 'ראיונות מועמדים'); continue }
  if (d === '2026-11-10') { rows.push({ profile_id: pid, action: 'check_in', logged_at: at(d, '09:05') }); continue }
  pair(d, '09:00', '17:30', day % 3 === 0 ? 'סינון קורות חיים' : null)
}
pair('2026-11-07', '10:00', '12:30', 'עבודה בשבת')
const { error } = await svc.from('attendance_log').insert(rows)
console.log('seeded', rows.length, 'rows', error?.message ?? 'ok')
