// Repair 71: bundle the pure TS modules (expenseMatch + movementEvidence + financeMoney + paperlessExpenses) for node scripts.
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const root = resolve('.')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r71-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const entry = resolve(root, 'src/lib/__r71_entry.ts')
writeFileSync(entry, "export * from './paperlessExpenses'\nexport * from './expenseMatch'\nexport * from './financeMoney'\nexport * as EV from './movementEvidence'\n")
const plug = { name: 'stub', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
const file = `${tmp}/r71.bundle.mjs`
try { await build({ input: entry, resolve: { alias: { '@': resolve(root, 'src') } }, plugins: [plug], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) }
finally { unlinkSync(entry) }
export const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
