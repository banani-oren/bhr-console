// Repair 55 QA — the admin strip follows the link: 0 opens → open the public page once → "נפתח פעם אחת"; and the raw
// token appears nowhere: DB (every text column of the link table + audit_log), Edge Function logs, the live bundle.
import { randomBytes, createHash } from 'node:crypto'
import { launch } from './cdp.mjs'
import { check, done, sql, state, signIn, mgmt } from './lib.mjs'
const s = state(); const N = s.users.N
const reset = [`delete from attendance_absences where profile_id='${N.id}' and work_date in ('2026-11-03','2026-11-10')`,
  `update attendance_month_approvals set status='requested', approved_at=null, approved_snapshot=null where profile_id='${N.id}' and month='2026-11-01'`]
for (const q of reset) await sql(q)
const admin = await signIn('admin')
const t = randomBytes(32).toString('base64url')
await admin.client.rpc('create_attendance_fill_link', { p_profile_id: N.id, p_month: '2026-11-01', p_token_hash: createHash('sha256').update(t).digest('hex') })
const p = await launch('admin', 1440)
const H = (x) => JSON.stringify(x)
const mouseClick = async (expr) => {
  const r = JSON.parse(await p.ev(`(()=>{const e=${expr};if(!e)return 'null';e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2})})()`))
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 })
  return true
}
const view = async () => {
  await p.nav('https://app.banani-hr.com/attendance', 5000); await p.closePopups()
  await mouseClick(`document.querySelectorAll('[data-testid=report-filters] [role=combobox]')[0]`); await p.sleep(500)
  await mouseClick(`[...document.querySelectorAll('[role=option]')].find(x=>x.innerText.trim()===${H(N.name + ' (לא פעיל)')})`); await p.sleep(500)
  await p.ev(`(()=>{const i=[...document.querySelectorAll('[data-testid=report-filters] input[type=date]')];const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))};set(i[0],'2026-11-01');set(i[1],'2026-11-30');return 1})()`)
  await p.sleep(300); await p.clickText('הפק דוח'); await p.sleep(4500)
  return p.text('[data-testid=fill-link-status]')
}
const s0 = await view()
check('before any open: "נפתח 0 פעמים"', s0?.includes('נפתח 0 פעמים'), s0)
const pub = await launch(null, 375, { login: false, mobile: true })
await pub.nav(`https://app.banani-hr.com/fill/${t}`, 6000)
check('public page opened', (await pub.ev(`document.querySelector('[data-testid=fill-page]')?.dataset.phase`)) === 'ready')
pub.close()
const s1 = await view()
check('after one open: "נפתח פעם אחת"', s1?.includes('נפתח פעם אחת') && s1.includes('בתוקף עד'), s1)
await p.shot('admin-opened-once')
p.close()

// raw tokens nowhere
const tokens = [t, s.liveUrl.split('/fill/')[1], s.revokedUrl.split('/fill/')[1]]
for (const tk of tokens) {
  const db = (await sql(`select (select count(*) from attendance_fill_links l where l::text like '%${tk}%') + (select count(*) from audit_log a where a::text like '%${tk}%') + (select count(*) from attendance_fill_rate r where r::text like '%${tk}%') n`)).body[0].n
  check(`token …${tk.slice(-6)}: not in the DB (links, audit_log, rate table)`, Number(db) === 0, db)
}
const bundle = await (await fetch('https://app.banani-hr.com/' + (await (await fetch('https://app.banani-hr.com/')).text()).match(/assets\/index-[^"]+\.js/)[0])).text()
check('no token in the live bundle', tokens.every((tk) => !bundle.includes(tk)))
// Supabase unified logs (Management API GET /analytics/endpoints/logs, table `logs`, column `source`; ≤ 24 h windows)
const until = new Date(); const since = new Date(until - 23 * 3600e3)
const lq = (q) => mgmt(`/analytics/endpoints/logs?iso_timestamp_start=${since.toISOString()}&iso_timestamp_end=${until.toISOString()}&sql=${encodeURIComponent(q)}`)
const seen = await lq("select count() n from logs where source in ('function_edge_logs','edge_logs') and position(event_message, 'attendance-fill') > 0")
console.log('attendance-fill requests in the window:', JSON.stringify(seen.body))
check('the log window really contains attendance-fill requests', Number(seen.body?.result?.[0]?.n ?? 0) > 0, seen.body)
for (const tk of tokens) {
  const r = await lq(`select source, count() n from logs where position(toString(log_attributes), '${tk}') > 0 or position(event_message, '${tk}') > 0 group by source`)
  check(`token …${tk.slice(-6)}: in NO log source (edge, function, postgres, postgrest, auth)`, r.status === 200 && !r.body?.error && (r.body.result ?? []).length === 0, r.body)
}
done()
