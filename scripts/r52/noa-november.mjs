// Repair 52 — READ-ONLY: what נועה פולק will need to complete for November 2026 (same model as the screens). Writes nothing.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { svc, todayJ, sql } from './lib.mjs'
const out = `${(process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')}/r52-noa-model.mjs`
await build({ input: resolve('src/lib/attendanceMonth.ts'), resolve: { alias: { '@': resolve('src') } }, platform: 'node', output: { file: out, format: 'esm' }, logLevel: 'silent' })
const M = await import(pathToFileURL(out).href)
const { data: p } = await svc.from('profiles').select('id, full_name, role').eq('full_name', 'נועה פולק').single()
const { data: ent } = await svc.from('attendance_log').select('*').eq('profile_id', p.id).gte('work_date', '2026-11-01').lte('work_date', '2026-11-30').order('logged_at')
const { data: abs } = await svc.from('attendance_absences').select('*').eq('profile_id', p.id).gte('work_date', '2026-11-01').lte('work_date', '2026-11-30')
const { data: ap } = await svc.from('attendance_month_approvals').select('*').eq('profile_id', p.id)
const days = M.buildMonthDays('2026-11', ent, todayJ(), abs)
const t = M.monthTotals(days)
const fmt = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
const wd = (d) => M.HE_DAYS[new Date(d + 'T12:00:00Z').getUTCDay()]
const tm = (iso) => new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jerusalem' }).format(new Date(iso))
console.log('employee', p.full_name, p.role, '| entries', ent.length, '| absences', abs.length, '| approval rows', ap.length)
console.log('totals', JSON.stringify({ hours: Math.round(t.hours * 100) / 100, presentDays: t.presentDays, workdays: t.workdays, missing: t.missingDays, openPairs: t.openPairs }))
console.log('MISSING workdays:', days.filter((d) => d.missing && !d.hasOpenPair).map((d) => `${wd(d.date)} ${fmt(d.date)}`).join(', ') || '—')
console.log('OPEN pairs:', days.filter((d) => d.hasOpenPair).map((d) => `${wd(d.date)} ${fmt(d.date)} (כניסה ${d.pairs.filter((x) => x.open).map((x) => tm(x.inEntry.logged_at)).join(', ')}${d.pairs.some((x) => !x.open) ? ' + זוג שלם' : ', אין זוג שלם'})`).join(' · ') || '—')
console.log('WEEKEND / holiday entries:', days.filter((d) => (d.type === 'weekend' || d.type === 'holiday') && d.pairs.length).map((d) => `${wd(d.date)} ${fmt(d.date)} ${d.pairs.map((x) => tm(x.inEntry.logged_at) + '–' + (x.outEntry ? tm(x.outEntry.logged_at) : '?')).join(', ')}`).join(' · ') || '—')
console.log('Days with SEVERAL pairs (the "orphan-looking" second rows belong here):', days.filter((d) => d.pairs.length > 1).map((d) => `${wd(d.date)} ${fmt(d.date)}: ${d.pairs.map((x) => tm(x.inEntry.logged_at) + '–' + (x.outEntry ? tm(x.outEntry.logged_at) : 'פתוח')).join(' | ')}`).join(' · ') || '—')
const odd = await sql(`select count(*) n from attendance_log where profile_id='${p.id}' and work_date between '2026-11-01' and '2026-11-30' and action='check_out'`)
console.log('check_out rows', odd.body[0].n, '/ check_in rows', ent.filter((e) => e.action === 'check_in').length)
