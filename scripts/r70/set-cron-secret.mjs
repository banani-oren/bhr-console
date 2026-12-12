// Repair 70 — the cron secret: random 48 bytes → edge secret R70_CRON_SECRET + Vault r70_cron_secret; the anon key → Vault
// r70_anon_key. Idempotent (re-running rotates the secret in both places). Never prints a value.
import { randomBytes } from 'node:crypto'
import { env, mgmt, sql } from '../paperless-probe/_env.mjs'
const secret = randomBytes(48).toString('base64url')
const r = await mgmt('/secrets', { method: 'POST', body: JSON.stringify([{ name: 'R70_CRON_SECRET', value: secret }]) })
console.log('edge secret →', r.status)
const lit = (s) => `'${s.replace(/'/g, "''")}'`
for (const [name, value] of [['r70_cron_secret', secret], ['r70_anon_key', env.VITE_SUPABASE_ANON_KEY]]) {
  const q = await sql(`do $$ declare v uuid; begin
    select id into v from vault.secrets where name = ${lit(name)};
    if v is null then perform vault.create_secret(${lit(value)}, ${lit(name)}); else perform vault.update_secret(v, ${lit(value)}); end if; end $$;`)
  console.log('vault', name, q.status)
}
const chk = await sql(`select name, length(decrypted_secret) len from vault.decrypted_secrets where name in ('r70_cron_secret','r70_anon_key')`)
console.log(JSON.stringify(chk.body))
