// read-only: what "בדוק" on Oren's שקנאי note verifies, given intent covered_by_one_invoice (what the interpreter is expected to
// return for his sentence). The REAL sources + the REAL matcher (same loadSources as the deployed fn). Nothing is stored.
import { pathToFileURL } from 'node:url'
import { svc } from './lib.mjs'
import { M } from './bundle.mjs'
const H = await import(pathToFileURL(process.env.TEMP.split(String.fromCharCode(92)).join('/') + '/r72-h.bundle.mjs').href)
const src = await H.loadSources(svc)
const n = (await svc.from('recon_notes').select('*').like('text', 'שקנאי נט — צריך לראות%').single()).data
const row = src.movements.find((m) => m.id === n.movement_id)
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const r = M.checkNote({ intent: 'covered_by_one_invoice', params: { supplier: 'שקנאי נט', whole_amount: true }, noteText: n.text, scope: n.scope, row, today, movements: src.movements, expenses: src.expenses, aliases: src.aliases, statusOf: src.statusOf, takenExpense: src.takenExpense, mail: null })
console.log('verdict:', r.verdict); console.log('answer:', r.answer); for (const l of r.lines) console.log('  ·', l); console.log(r.searched)
console.log('apply plan:', r.apply ? `${r.apply.kind} — ${r.apply.movementIds.length} payments → doc ${r.apply.docNumber}` : 'none')
