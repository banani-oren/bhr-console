import { sql } from '../paperless-probe/_env.mjs'
const q = async (s) => console.log(JSON.stringify((await sql(s)).body))
await q(`select profile_id, ms_upn, connected_at, last_used_at, last_error, granted_scopes from ms_mail_connections`)
await q(`select extname, extversion from pg_extension where extname in ('pg_cron','pg_net','vault','supabase_vault')`)
await q(`select name from pg_available_extensions where name in ('pg_cron','pg_net')`)
await q(`select column_name, data_type from information_schema.columns where table_name='finance_sync_settings' order by ordinal_position`)
await q(`select column_name from information_schema.columns where table_name='cashflow_settings' order by ordinal_position`)
await q(`select to_char(txn_date,'YYYY-MM') m, count(*) from finance_movements where kind='spend' and amount>0 group by 1 order by 1`)
await q(`select status, count(*), max(finished_at) from paperless_expense_syncs group by 1`)
