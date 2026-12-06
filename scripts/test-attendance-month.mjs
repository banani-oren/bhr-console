#!/usr/bin/env node
// Repair 52 — unit tests of the monthly attendance model (src/lib/attendanceMonth.ts → buildMonthDays / monthTotals /
// approvalBlockers). `npm run test:attendance-month`. Synthetic data only; the holiday month is read from the LIVE
// il_non_working_days table (when SUPABASE_ACCESS_TOKEN is in .env.local) and must match the TS calendar.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'rolldown'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const out = `${tmp}/r52-attendance-month.bundle.mjs`
await build({
  input: resolve(root, 'src/lib/attendanceMonth.ts'),
  resolve: { alias: { '@': resolve(root, 'src') } },
  platform: 'node',
  output: { file: out, format: 'esm' },
  logLevel: 'silent',
})
const M = await import(pathToFileURL(out).href + '?t=' + Date.now())

let fails = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) fails++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got=${JSON.stringify(got)}\n     want=${JSON.stringify(want)}`}`)
}

// Israel wall-clock → ISO (winter = UTC+2; every test date below is in IST, Nov–Dec, or Sept IDT handled by offset arg)
const at = (date, hhmm, off = 2) => {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h - off, m)).toISOString()
}
let seq = 0
const e = (date, action, hhmm, off) => ({ id: `e${++seq}`, profile_id: 'p', action, logged_at: at(date, hhmm, off), work_date: date, notes: null, created_at: '' })
const pair = (date, a, b, off) => [e(date, 'check_in', a, off), e(date, 'check_out', b, off)]

// ── 1. November 2026, synthetic employee, viewed on 06/12/2026 (a past month) ──
const nov = [
  ...pair('2026-11-01', '09:00', '17:00'),
  ...pair('2026-11-02', '09:00', '12:00'), ...pair('2026-11-02', '13:00', '17:30'), // two pairs on one day
  e('2026-11-03', 'check_in', '09:00'), // open pair, nothing else
  ...pair('2026-11-04', '09:00', '17:00'), e('2026-11-04', 'check_in', '18:00'), // complete + open on one day
  ...pair('2026-11-07', '10:00', '12:00'), // Saturday entry
]
const absN = [{ work_date: '2026-11-05', kind: 'vacation', note: null }, { work_date: '2026-11-08', kind: 'sick', note: 'חום' }, { work_date: '2026-11-09', kind: 'unexcused', note: null }]
const days = M.buildMonthDays('2026-11', nov, '2026-12-06', absN)
check('November: 30 rows', days.length, 30)
check('November: ascending, first = 01/11, last = 30/11', [days[0].date, days[29].date], ['2026-11-01', '2026-11-30'])
check('November: strictly ascending', days.every((d, i) => i === 0 || d.date > days[i - 1].date), true)
const fri = days.filter((d) => d.weekday === 5).map((d) => d.date)
const sat = days.filter((d) => d.weekday === 6).map((d) => d.date)
check('Fridays present', fri, ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27'])
check('Saturdays present', sat, ['2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28'])
check('a Friday is type weekend / status weekend', [days[5].type, days[5].status], ['weekend', 'weekend'])
const d2 = days.find((d) => d.date === '2026-11-02')
check('two pairs on 02/11 stay on ONE day row', [d2.pairs.length, d2.status, Math.round(d2.hours * 100) / 100], [2, 'present', 7.5])
const d3 = days.find((d) => d.date === '2026-11-03')
check('open pair only (03/11) → open_pair, flagged open, missing', [d3.status, d3.pairs[0].open, d3.hasOpenPair, d3.missing], ['open_pair', true, true, true])
const d4 = days.find((d) => d.date === '2026-11-04')
check('complete + open on 04/11 → open_pair, not missing', [d4.status, d4.pairs.length, d4.missing, d4.hours], ['open_pair', 2, false, 8])
const d7 = days.find((d) => d.date === '2026-11-07')
check('Saturday entry shows and is counted, type weekend, never missing', [d7.type, d7.status, d7.hours, d7.missing], ['weekend', 'present', 2, false])
const d5 = days.find((d) => d.date === '2026-11-05')
check('absence day 05/11 → absence:vacation, carries kind', [d5.status, d5.absence?.kind, d5.missing], ['absence:vacation', 'vacation', false])
check('absence note kept (08/11 sick)', days.find((d) => d.date === '2026-11-08').absence, { kind: 'sick', note: 'חום' })
check('missing day 10/11 (Tuesday, nothing)', days.find((d) => d.date === '2026-11-10').status, 'missing')

const t = M.monthTotals(days)
check('November workdays = 22 (Sun 01/11 … Mon 30/11, no holiday)', t.workdays, 22)
check('November workdays to date (past month) = all 22', t.workdaysToDate, 22)
check('hours = 8 + 7.5 + 8 + 2 = 25.5', Math.round(t.hours * 100) / 100, 25.5)
check('days present counts the Saturday entry (01, 02, 04, 07)', t.presentDays, 4)
check('present workdays = 3', t.presentWorkdays, 3)
check('absences: חופש 1, מחלה 1, היעדרות ללא אישור 1', [t.vacation, t.sick, t.unexcused], [1, 1, 1])
check('open pairs = 2 (03/11, 04/11 18:00)', t.openPairs, 2)
check('expected hours = 22 × 8.4', t.expectedHours, 184.8)
check('IDENTITY present + absences + missing = workdays to date', t.presentWorkdays + t.vacation + t.sick + t.unexcused + t.missingDays, t.workdaysToDate)
const blk = M.approvalBlockers(days)
check('approval blockers list the open-pair dates', blk.open, ['2026-11-03', '2026-11-04'])
check('approval blockers: missing includes 03/11 (open only), excludes absences', blk.missing.includes('2026-11-03') && !blk.missing.includes('2026-11-05'), true)
check('missing count = blockers.missing length', t.missingDays, blk.missing.length)

// ── 2. A month containing a holiday from il_non_working_days: September 2026, viewed on 06/12/2026 ──
let liveHolidays = null
try {
  const env = Object.fromEntries(readFileSync(resolve(root, '.env.local'), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]))
  if (env.SUPABASE_ACCESS_TOKEN) {
    const r = await fetch('https://api.supabase.com/v1/projects/szunbwkmldepkwpxojma/database/query', {
      method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ query: "select to_char(day,'YYYY-MM-DD') d, name from il_non_working_days where day between '2026-09-01' and '2026-09-30' order by day" }),
    })
    if (r.ok) liveHolidays = await r.json()
  }
} catch { /* offline: TS list only */ }
const sep = M.buildMonthDays('2026-09', [...pair('2026-09-13', '10:00', '11:00', 3)], '2026-12-06', [])
const hol = sep.filter((d) => d.type === 'holiday').map((d) => d.date)
check('September 2026 holiday rows (TS calendar)', hol, ['2026-09-12', '2026-09-13', '2026-09-21', '2026-09-26'])
if (liveHolidays) check('… equal the LIVE il_non_working_days rows for September', hol, liveHolidays.map((x) => x.d))
else console.log('SKIP  live il_non_working_days comparison (no token)')
const yk = sep.find((d) => d.date === '2026-09-21')
check('Yom Kippur (Monday) → holiday with its name, not missing', [yk.status, yk.holidayName, yk.missing], ['holiday', 'יום כיפור', false])
const rh2 = sep.find((d) => d.date === '2026-09-13')
check('a pair entered on a holiday still shows and counts', [rh2.type, rh2.status, rh2.hours], ['holiday', 'present', 1])
const erev = sep.find((d) => d.date === '2026-09-20')
check('erev Yom Kippur (Sunday) = erev type, workday, 7 expected hours', [erev.type, erev.workday, erev.expectedHours], ['erev', true, 7])
const ts = M.monthTotals(sep)
check('September workdays = 20 (22 Sun–Thu minus 13/09 and 21/09)', ts.workdays, 20)
check('September identity holds', ts.presentWorkdays + ts.vacation + ts.sick + ts.unexcused + ts.missingDays, ts.workdaysToDate)
check('September holiday entry counted in days present, not in present workdays', [ts.presentDays, ts.presentWorkdays], [1, 0])

// ── 3. Current month: today is not checked; future days are 'future' ──
const dec = M.buildMonthDays('2026-12', [...pair('2026-12-01', '09:00', '17:00'), e('2026-12-06', 'check_in', '09:00')], '2026-12-06', [{ work_date: '2026-12-02', kind: 'sick', note: null }])
const td = dec.find((d) => d.date === '2026-12-06')
check('today with an open check-in is not open_pair/missing (still being reported)', [td.status, td.missing, td.isToday], ['future', false, true])
check('tomorrow → type future, status future', [dec[6].type, dec[6].status], ['future', 'future'])
const tdec = M.monthTotals(dec)
check('current month: workdays to date = 1–3 Dec (Tue–Thu) = 3', tdec.workdaysToDate, 3)
check('current month: missing = 03/12 only', M.approvalBlockers(dec).missing, ['2026-12-03'])
check('current month: open pairs on checked days = 0 (today excluded)', tdec.openPairs, 0)
check('current month identity holds', tdec.presentWorkdays + tdec.vacation + tdec.sick + tdec.unexcused + tdec.missingDays, tdec.workdaysToDate)

// ── 4. Empty month ──
const empty = M.monthTotals(M.buildMonthDays('2026-11', [], '2026-12-06', []))
check('empty past month: every workday missing', [empty.missingDays, empty.workdaysToDate, empty.hours, empty.presentDays], [22, 22, 0, 0])

// ── 5. labels ──
check('absence labels', M.ABSENCE_LABEL, { vacation: 'חופש', sick: 'מחלה', unexcused: 'היעדרות ללא אישור' })
check('month label', M.monthLabel('2026-11'), 'נובמבר 2026')

writeFileSync(`${tmp}/r52-unit-result.txt`, String(fails))
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS')
process.exitCode = fails ? 1 : 0
