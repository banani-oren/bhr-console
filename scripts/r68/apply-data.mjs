// Repair 68 — the settings row: business account suffix + private cards (from env, never in git) + the library URL
// (read from the local OneDrive sync config). Idempotent.  R68_SUFFIX=<last 3 digits> R68_PRIVATE=<last4,...> node scripts/r68/apply-data.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { env, REF } from '../paperless-probe/_env.mjs'
const svc = createClient(`https://${REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const suffix = process.env.R68_SUFFIX ?? '', priv = (process.env.R68_PRIVATE ?? '').split(',').filter(Boolean)
if (!/^\d{3,4}$/.test(suffix)) throw new Error('R68_SUFFIX required')
const dir = process.env.LOCALAPPDATA + '/Microsoft/OneDrive/settings/Business1'
let base = null
for (const n of readdirSync(dir).filter((n) => n.startsWith('ClientPolicy_'))) {
  const t = readFileSync(dir + '/' + n).toString('utf16le').replace(/\0/g, '')
  if (/SiteTitle = Shared Folders/.test(t)) base = /DavUrlNamespace = (\S.*?\/)\s*$/m.exec(t)?.[1]
}
const folder_url = base ? base + 'BANANI HR/BHR OFFICE/FINANCE' : null
const { error } = await svc.from('finance_sync_settings').update({ business_account_suffix: suffix, private_cards: priv, folder_url }).eq('singleton', true)
if (error) throw error
console.log('settings updated; private cards', priv.length, '; folder url', folder_url ? 'set' : 'NOT FOUND')
