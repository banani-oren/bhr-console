// Repair 54 — read-only re-check of the live /attendance picker after Nadia's deactivation (throwaway [TEST-R54] admin, removed at the end).
import { svc, sql, saveState, check, done, env, URL_, TAG } from './lib.mjs'
import { launch } from './cdp.mjs'
const NAME = 'נדיה צימרמן'
const email = 'test-r54-picker@example.com', password = 'R54-' + Math.random().toString(36).slice(2) + 'Aa1!'
const { data: cu, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} בודק`, role: 'admin' } })
if (error) throw new Error(error.message)
const id = cu.user.id
await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${id}', '${TAG} בודק', '${email}', 'admin', true, 'active') on conflict (id) do update set role='admin', status='active', password_set=true`)
saveState({ users: { admin: { id, email, password } } })
try {
  const p = await launch('admin', 1440)
  await p.nav('https://app.banani-hr.com/attendance', 6000); await p.closePopups()
  console.log('at', await p.ev('location.href'), JSON.stringify((await p.ev('document.body.innerText')).slice(0, 300)))
  check('report filters rendered', await p.wait(`!!document.querySelector('[data-testid=report-filters] [role=combobox]')`, 15000))
  const r0 = JSON.parse(await p.ev(`(()=>{const e=document.querySelectorAll('[data-testid=report-filters] [role=combobox]')[0];e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r0.x, y: r0.y, button: 'left', clickCount: 1 })
  await p.sleep(800)
  const opts = await p.ev(`[...document.querySelectorAll('[role=option]')].map(x=>x.innerText.trim())`)
  check('picker shows "נדיה צימרמן (לא פעיל)", listed after the active employees', opts.includes(`${NAME} (לא פעיל)`) && !opts.includes(NAME) && opts.indexOf(`${NAME} (לא פעיל)`) === opts.length - 1, opts)
  await p.shot('20-attendance-picker-nadia')
  p.close()
} finally {
  await sql(`delete from profiles where id='${id}'`)
  const r = await fetch(`${URL_}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })
  const left = await sql(`select (select count(*) from profiles where email like 'test-r54-%' or full_name like '${TAG}%') p, (select count(*) from auth.users where email like 'test-r54-%') u`)
  console.log('throwaway admin removed', r.status, JSON.stringify(left.body))
}
done()
