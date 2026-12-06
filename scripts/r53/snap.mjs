// node scripts/r53/snap.mjs before|after — recruiter dashboard DOM text + /bonuses-free element inventory, and the
// bonus block's element list (employee + admin). Compares "after" with "before" for the dashboard (must be identical).
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { launch } from './cdp.mjs'
const mode = process.argv[2]
const T = process.env.TEMP.split(String.fromCharCode(92)).join('/')
const file = `${T}/r53-snap.json`
const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
const out = {}
const block = (p) => p.ev(`(()=>{const b=document.querySelector('[data-testid=month-bonus]');if(!b)return null;return JSON.stringify({text:b.innerText,ids:[...b.querySelectorAll('[data-testid]')].map(e=>e.dataset.testid)})})()`).then((x) => x && JSON.parse(x))
{
  const p = await launch('ui', 1440)
  await p.nav('https://app.banani-hr.com/', 9000)
  out.dashboard = await p.ev(`document.querySelector('main')?.innerText ?? document.body.innerText`)
  out.dashboardIds = await p.ev(`JSON.stringify([...document.querySelectorAll('main [data-testid]')].map(e=>e.dataset.testid))`)
  await p.shot(`snap-${mode}-recruiter-dashboard`)
  await p.nav('https://app.banani-hr.com/attendance?month=2026-11', 8000)
  out.employeeBlock = await block(p)
  await p.ev(`document.querySelector('[data-testid=month-bonus]')?.scrollIntoView({block:'center'})`); await p.sleep(300)
  await p.shot(`snap-${mode}-employee-block`)
  p.close()
}
all[mode] = out
writeFileSync(file, JSON.stringify(all, null, 1))
console.log(mode, 'dashboard chars', out.dashboard.length, '\nemployee block:', JSON.stringify(out.employeeBlock))
if (mode === 'after' && all.before) {
  console.log(all.before.dashboard === out.dashboard ? 'DASHBOARD TEXT IDENTICAL' : 'DASHBOARD TEXT DIFFERS')
  console.log(all.before.dashboardIds === out.dashboardIds ? 'DASHBOARD testids IDENTICAL' : 'DASHBOARD testids DIFFER')
}
