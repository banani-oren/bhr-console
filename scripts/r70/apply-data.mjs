// Repair 70 — the first automatic run is the one of 01/2027 (05/01/2027 09:30, covering 12/2026): the December run is
// marked as done so the cron never sends a catch-up mail the day after the deploy.
import { sql } from '../paperless-probe/_env.mjs'
console.log(JSON.stringify((await sql(`update invoice_mail_settings set last_monthly_run_month = '2026-12', updated_at = now() where singleton and last_monthly_run_month is null returning last_monthly_run_month`)).body))
