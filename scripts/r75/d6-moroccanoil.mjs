// Repair 75 D6 (requested by Oren): on שמן מרוקאי ישראל בע"מ replace nofar@moroccanoil.com with nofarh@moroccanoil.com in clients.email
// (if nofarh@ is already there, just remove the wrong one). Every other address is kept as typed. Prints the row before and after.
// node scripts/r75/d6-moroccanoil.mjs          → dry run (prints the plan)
// node scripts/r75/d6-moroccanoil.mjs --apply  → writes
import { svc } from './lib.mjs'
const apply = process.argv.includes('--apply')
const { data: rows, error } = await svc.from('clients').select('id, name, email, contact_name').or('name.ilike.%מרוקאי%,email.ilike.%moroccanoil%')
if (error) throw new Error(error.message)
console.log('matches:', JSON.stringify(rows, null, 1))
if (rows.length !== 1) { console.log('expected exactly one client — stopping'); process.exit(1) }
const c = rows[0]
const WRONG = 'nofar@moroccanoil.com', RIGHT = 'nofarh@moroccanoil.com'
const parts = (c.email ?? '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
const hasRight = parts.some((p) => p.toLowerCase() === RIGHT)
const out = []
for (const p of parts) {
  if (p.toLowerCase() === WRONG) { if (!hasRight && !out.some((x) => x.toLowerCase() === RIGHT)) out.push(RIGHT) } else out.push(p)
}
const next = out.join(', ')
console.log('BEFORE:', JSON.stringify(c.email))
console.log('AFTER :', JSON.stringify(next))
if (!parts.some((p) => p.toLowerCase() === WRONG)) { console.log('the wrong address is not on the card — nothing to do'); process.exit(0) }
if (!apply) { console.log('(dry run)'); process.exit(0) }
const { error: upErr } = await svc.from('clients').update({ email: next }).eq('id', c.id)
if (upErr) throw new Error(upErr.message)
const { data: after } = await svc.from('clients').select('id, name, email').eq('id', c.id).single()
console.log('ROW AFTER (re-read):', JSON.stringify(after))
