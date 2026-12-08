// Repair 60 Part B1 — READ-ONLY look at the real 10184 row in דוחות חיוב (throwaway [TEST-R60] admin, cdp.mjs guard blocks
// every Paperless/Microsoft call; nothing is clicked). Deletes the throwaway user afterwards.
import { svc, sql, state, saveState, TAG, URL_, env } from './lib.mjs'
import { launch, sleep } from './cdp.mjs'
const email = 'test-r60-admin@example.com', password = 'R60v-' + Math.random().toString(36).slice(2) + 'Aa1!'
const { data: u } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} admin` } })
await sql(`insert into profiles (id, full_name, email, role, password_set, status) values ('${u.user.id}', '${TAG} admin', '${email}', 'admin', true, 'active') on conflict (id) do update set role='admin', full_name='${TAG} admin', password_set=true, status='active'`)
saveState({ users: { admin: { id: u.user.id, email, password } } })
try {
  const p = await launch('admin', 1440)
  await p.nav('https://app.banani-hr.com/billing-reports?client=15989afa-0425-43ef-b264-24d214103aad', 5000)
  await p.closePopups(); await p.wait(`document.querySelectorAll('tbody tr').length>0`, 10000); await sleep(1000)
  const r = await p.ev(`(()=>{const i=[...document.querySelectorAll('[data-testid=row-invoice-number]')].find(x=>x.value==='10184');const tr=i?.closest('tr');
    return JSON.stringify({title:i?.title, attr:i?.dataset.allocation, rowAction:!!tr?.querySelector('[data-testid^=row-bill-allocation]')})})()`)
  console.log('10184 row', r)
  console.log('requests to Paperless functions from the page:', JSON.stringify(await p.reqs()))
  p.close()
} finally {
  await sql(`delete from profiles where id='${u.user.id}'`)
  const x = await fetch(`${URL_}/auth/v1/admin/users/${u.user.id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })
  console.log('throwaway admin deleted', x.status)
}
