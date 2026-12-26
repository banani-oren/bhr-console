// Repair 87: the old "nothing found" rows are removed once so every supplier is searched by the new rules. Backup first; a typed address
// (source manual AND channel email) and portal / e-mail rows are never touched.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { sql } from './lib.mjs'
const F = 'scripts/r87/out/none-rows-backup.json'; mkdirSync('scripts/r87/out', { recursive: true })
if (existsSync(F)) { console.log('already done'); process.exit() }
const W = "channel='none' and address is null and checked is null"
const rows = (await sql(`select * from supplier_contacts where ${W}`)).body; writeFileSync(F, JSON.stringify(rows, null, 1))
const count = async () => JSON.stringify((await sql('select channel, source, count(*)::int n from supplier_contacts group by 1,2 order by 1,2')).body)
console.log('before', await count(), '· backed up', rows.length)
const del = (await sql(`delete from supplier_contacts where ${W} returning supplier_key`)).body
console.log('deleted', del.length); console.log('after', await count())
