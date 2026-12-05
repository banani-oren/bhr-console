// Throwaway administration + recruiter accounts ([TEST-R49]); no real user is ever authenticated.
import { launch } from './cdp.mjs'
import { svc, sql, state, saveState, TAG } from './lib.mjs'
const s = state()
let fails = 0
const check = (n, c, x = '') => { if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + String(x).slice(0, 300)}`) }
for (const role of ['administration', 'recruiter']) {
  const email = `test-r49-${role}@example.com`, password = 'R49-' + Math.random().toString(36).slice(2) + 'Aa1!'
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${role}` } })
  if (error) throw new Error(error.message)
  await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${data.user.id}', '${TAG} ${role}', '${email}', '${role}', true, 'active') on conflict (id) do update set role='${role}', password_set=true`)
  s.users[role] = { id: data.user.id, email, password }
}
saveState(s)
for (const role of ['administration', 'recruiter']) {
  const p = await launch(role, 1440)
  await p.nav('https://app.banani-hr.com/', 6000); await p.closePopups()
  await p.sleep(1500)
  const has = await p.count('[data-testid=status-picture]')
  const txt = await p.ev(`document.body.innerText`)
  check(`${role}: no תמונת מצב section`, has === 0 && !txt.includes('תמונת מצב'))
  check(`${role}: dashboard rendered`, txt.length > 200, txt.slice(0, 100))
  await p.shot('role-' + role)
  check(`${role}: no horizontal scroll`, await p.hscroll())
  p.close()
}
console.log(fails ? `FAILS ${fails}` : 'ALL PASS')
