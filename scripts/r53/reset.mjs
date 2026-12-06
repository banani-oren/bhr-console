// node scripts/r53/reset.mjs — clears the [TEST-R53] approvals + absences so qa-ui.mjs can run again (seeded attendance/deals stay).
import { svc, state } from './lib.mjs'
const s = state()
for (const k of ['ui', 'nomodel']) {
  await svc.from('attendance_month_approvals').delete().eq('profile_id', s.users[k].id)
  await svc.from('attendance_absences').delete().eq('profile_id', s.users[k].id)
}
console.log('reset ok')
