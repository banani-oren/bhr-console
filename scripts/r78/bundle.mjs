// bundles the Repair 78 pure libs (src/lib) to $TEMP/r78-libs.bundle.mjs and imports them (for scripts + unit tests)
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'rolldown'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r78-supabase-stub.ts`
writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const entry = resolve(root, 'src/lib/__r78_entry.ts')
const out = `${tmp}/r78-libs.bundle.mjs`
export async function loadLibs(mods = ['pdfItems', 'iditPnl', 'pnlIncome']) {
  writeFileSync(entry, mods.map((m) => `export * from './${m}'`).join('\n') + '\n')
  try {
    await build({ input: entry, output: { file: out, format: 'esm' }, platform: 'node', logLevel: 'silent',
      plugins: [{ name: 'stub', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }],
      resolve: { alias: { '@': resolve(root, 'src') } } })
  } finally { unlinkSync(entry) }
  return import(pathToFileURL(out).href + '?t=' + Date.now())
}
