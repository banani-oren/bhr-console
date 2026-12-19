// Repair 82: bundle the pure TS modules (supplierContact + expenseMatch) for node scripts / unit tests.
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const root = resolve('.')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r82-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const entry = resolve(root, 'src/lib/__r82_entry.ts')
writeFileSync(entry, "export * from './supplierContact'\nexport * as X from './expenseMatch'\n")
const plug = { name: 'stub', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
const file = `${tmp}/r82.bundle.mjs`
try { await build({ input: entry, resolve: { alias: { '@': resolve(root, 'src') } }, plugins: [plug], platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) }
finally { unlinkSync(entry) }
export const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
