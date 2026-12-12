// Repair 70: bundle the pure TS modules (invoiceMail + expenseMatch) for node scripts.
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const root = resolve('.')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const entry = resolve(root, 'src/lib/__r70_entry.ts')
writeFileSync(entry, "export * from './invoiceMail'\nexport * as X from './expenseMatch'\n")
const file = `${tmp}/r70.bundle.mjs`
try { await build({ input: entry, resolve: { alias: { '@': resolve(root, 'src') } }, platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) }
finally { unlinkSync(entry) }
export const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
