#!/usr/bin/env node
// Repair 75 — unit tests of the "new recipient → client card" rules (src/lib/clientRecipients.ts, as copied into the edge functions).
//   npm run sync:edge && npm run test:client-recipients
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const rel = (p) => resolve(root, p).split(String.fromCharCode(92)).join('/')
writeFileSync(`${tmp}/r75-unit-entry.ts`, `export * from '${rel('supabase/functions/send-billing-email/lib/clientRecipients.ts')}'\nexport * as Rem from '${rel('supabase/functions/send-payment-reminder/lib/clientRecipients.ts')}'\n`)
execSync(`npx rolldown "${tmp}/r75-unit-entry.ts" --format esm --platform node -o "${tmp}/r75-unit.bundle.mjs"`, { stdio: 'pipe', cwd: root })
const R = await import(pathToFileURL(`${tmp}/r75-unit.bundle.mjs`).href + '?t=' + Date.now())

let fails = 0, n = 0
const check = (name, got, want) => {
  n++
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) fails++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got=${JSON.stringify(got)}\n     want=${JSON.stringify(want)}`}`)
}

console.log('— new-address detection (case + whitespace) —')
const card = 'nofar@moroccanoil.com, Dana@Client.co.il; ops@client.co.il  billing@client.co.il'
check('on card: exact', R.isOnCard('nofar@moroccanoil.com', card), true)
check('on card: different case', R.isOnCard('DANA@client.CO.IL', card), true)
check('on card: surrounding spaces', R.isOnCard('  ops@client.co.il  ', card), true)
check('on card: whitespace-separated entry', R.isOnCard('billing@client.co.il', card), true)
check('not on card: one letter differs (nofarh@)', R.isOnCard('nofarh@moroccanoil.com', card), false)
check('empty card → everything new', R.newRecipients(['a@x.com', 'B@y.com'], null), ['a@x.com', 'B@y.com'])
check('newRecipients keeps order, de-dupes case-insensitively', R.newRecipients(['dana@client.co.il', 'new1@x.com', 'NEW1@x.com', 'new2@x.com'], card), ['new1@x.com', 'new2@x.com'])

console.log('— append without duplicates (existing text kept as is) —')
check('append to a mixed-separator card keeps it verbatim', R.appendToCardEmail(card, ['nofarh@moroccanoil.com']), { value: card + ', nofarh@moroccanoil.com', added: ['nofarh@moroccanoil.com'] })
check('already on card (other case) → no change', R.appendToCardEmail(card, ['NOFAR@moroccanoil.com']), { value: card, added: [] })
check('duplicate in request → added once', R.appendToCardEmail('a@x.com', ['b@x.com', 'B@X.com']), { value: 'a@x.com, b@x.com', added: ['b@x.com'] })
check('empty card → comma-separated', R.appendToCardEmail(null, ['a@x.com', 'b@x.com']), { value: 'a@x.com, b@x.com', added: ['a@x.com', 'b@x.com'] })
check('blank card string → no leading comma', R.appendToCardEmail('   ', ['a@x.com']), { value: 'a@x.com', added: ['a@x.com'] })
check('invalid address skipped', R.appendToCardEmail('a@x.com', ['not-an-email']), { value: 'a@x.com', added: [] })
check('nothing to add → value unchanged (null stays null)', R.appendToCardEmail(null, []), { value: null, added: [] })
check('trimmed on save', R.appendToCardEmail('a@x.com', ['  c@x.com ']), { value: 'a@x.com, c@x.com', added: ['c@x.com'] })

console.log('— D5: Oren\'s own addresses are never saved / offered —')
for (const a of ['bananioren@gmail.com', 'BananiOren@Gmail.com', 'oren@banani-hr.com', 'x@BANANI-HR.COM', 'a@mail.banani-hr.com', 'noa@recruiters.co.il']) {
  check(`own: ${a}`, R.isOwnAddress(a), true)
  check(`  not savable: ${a}`, R.isSavableAddress(a), false)
}
check('gmail of someone else is savable', R.isSavableAddress('client@gmail.com'), true)
check('look-alike domain is savable (notbanani-hr.com)', R.isSavableAddress('a@notbanani-hr.com'), true)
check('savableNewRecipients drops own addresses', R.savableNewRecipients(['oren@banani-hr.com', 'bananioren@gmail.com', 'new@client.com'], ''), ['new@client.com'])
check('own address never appended', R.appendToCardEmail('a@x.com', ['oren@banani-hr.com', 'bananioren@gmail.com']), { value: 'a@x.com', added: [] })

console.log('— server filter of the save request —')
check('only addresses that are recipients of this send', R.filterSaveRequest(['a@x.com', 'b@x.com'], ['A@x.com']), ['a@x.com'])
check('not an array → nothing', R.filterSaveRequest('a@x.com', ['a@x.com']), [])
check('non-strings ignored', R.filterSaveRequest([1, null, 'a@x.com'], ['a@x.com']), ['a@x.com'])
check('own address in request → dropped', R.filterSaveRequest(['oren@banani-hr.com'], ['oren@banani-hr.com']), [])

console.log('— saveRecipientsOnCard (mock DB) —')
function db(row, failUpdate = false) {
  const calls = []
  return {
    calls,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
      update: (patch) => ({ eq: async () => { calls.push(patch); return { error: failUpdate ? { message: 'x' } : null } } }),
    }),
  }
}
{
  const d = db({ id: 'c', email: 'a@x.com' })
  check('writes the appended value', [await R.saveRecipientsOnCard(d, 'c', ['b@x.com']), d.calls], [{ saved: ['b@x.com'] }, [{ email: 'a@x.com, b@x.com' }]])
  const d2 = db({ id: 'c', email: 'a@x.com' })
  check('nothing new → no write', [await R.saveRecipientsOnCard(d2, 'c', ['A@x.com']), d2.calls], [{ saved: [] }, []])
  const d3 = db({ id: 'c', email: 'a@x.com' })
  check('empty list → no read, no write', [await R.saveRecipientsOnCard(d3, 'c', []), d3.calls], [{ saved: [] }, []])
  const d4 = db({ id: 'c', email: 'a@x.com' }, true)
  const r4 = await R.saveRecipientsOnCard(d4, 'c', ['b@x.com'])
  check('failed write → warning, nothing reported saved', [r4.saved, !!r4.warning], [[], true])
  const r5 = await R.saveRecipientsOnCard(db(null), 'c', ['b@x.com'])
  check('client missing → warning', [r5.saved, !!r5.warning], [[], true])
}
check('reminder copy == invoice copy (same module)', R.Rem.appendToCardEmail(card, ['z@z.com']), R.appendToCardEmail(card, ['z@z.com']))

console.log(`\n${n - fails}/${n} passed`)
process.exit(fails ? 1 : 0)
