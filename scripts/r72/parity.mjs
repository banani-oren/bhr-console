// read-only (build the old matcher first: git show <pre-72 sha>:src/lib/expenseMatch.ts > %TEMP%/em-old.ts && npx rolldown %TEMP%/em-old.ts --format esm --platform node -o %TEMP%/em-old.mjs)
// the matcher before Repair 72 vs now on the REAL data, no links / rules.
// The only allowed differences: rows the new 12-month series step suggests (how 'series'), and the 1:1 suggestions they displaced.
import { M } from './bundle.mjs'
import { pathToFileURL } from 'node:url'
import { svc, check, summary } from './lib.mjs'
const T = process.env.TEMP.split(String.fromCharCode(92)).join('/')
const H = await import(pathToFileURL(T + '/r72-h.bundle.mjs').href)
const O = await import(pathToFileURL(T + '/em-old.mjs').href)
const s = await H.loadSources(svc)
const decs = (await svc.from('expense_recon_decisions').select('*')).data
const cm = new Set(Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`))
const inp = { movements: s.movements, expenses: s.expenses, decisions: decs, aliases: s.aliases, coveredMonths: cm }
const a = O.reconcileExpenses(inp), b = M.reconcileExpenses(inp), b2 = M.reconcileExpenses({ ...inp, links: [], seriesRules: [] })
const key = (r) => JSON.stringify(r.movements.map((x) => [x.m.id, x.status, x.how ?? null, x.expenseIds]))
check('links/rules empty = no links/rules', key(b) === key(b2))
const old = new Map(a.movements.map((x) => [x.m.id, x])), diffs = []
for (const x of b.movements) { const o = old.get(x.m.id); if (o.status !== x.status || (o.how ?? null) !== (x.how ?? null) || o.expenseIds.join() !== x.expenseIds.join()) diffs.push({ id: x.m.id, d: x.m.description.trim(), amt: x.m.amount, from: `${o.status}/${o.how ?? ''}`, to: `${x.status}/${x.how ?? ''}` }) }
const bad = diffs.filter((d) => !/series/.test(d.to) && !/^suggested/.test(d.from))
check('every difference is a new series suggestion (or a 1:1 suggestion it displaced)', bad.length === 0, JSON.stringify(bad.slice(0, 5)))
check('no documented / private / not_required row changed', diffs.every((d) => !/^(documented|private|not_required)/.test(d.from)))
console.log('differences:', diffs.length); for (const d of diffs) console.log(' ', d.from, '→', d.to, d.d, (d.amt / 100).toFixed(2))
summary()
