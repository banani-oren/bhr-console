// Bundles the REAL edge handler (+ its PaperlessError class) and the real paperlessBill.ts for Node-side QA.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const root = process.cwd().replace(/\\/g, '/')
const tmp = process.env.TEMP.replace(/\\/g, '/')

export async function loadHandler() {
  const entry = `${tmp}/r45-entry-handler.ts`
  writeFileSync(
    entry,
    `export { handle } from '${root}/supabase/functions/paperless-invoice/handler.ts'\n` +
      `export { PaperlessError } from '${root}/supabase/functions/paperless-invoice/lib/paperless.ts'\n`,
  )
  const out = `${tmp}/r45-handler.bundle.mjs`
  execSync(`npx rolldown "${entry}" --format esm --platform node -o "${out}"`, { stdio: 'pipe' })
  return import(pathToFileURL(out).href + '?t=' + Date.now())
}

export async function loadBill() {
  const out = `${tmp}/r45-bill.bundle.mjs`
  execSync(`npx rolldown supabase/functions/paperless-invoice/lib/paperlessBill.ts --format esm --platform node -o "${out}"`, { stdio: 'pipe' })
  return import(pathToFileURL(out).href + '?t=' + Date.now())
}
