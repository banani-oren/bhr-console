-- Repair 78 — the daily P&L tick: pnl-sync { action: 'tick' } = look for a new עידית report in Oren's mailbox (read-only)
-- + ONE Paperless income search when the last ok one is older than 20 h. Sun–Thu 05:20 UTC (07:20/08:20 Jerusalem).
-- Same Vault secrets as Repair 70 (r70_anon_key, r70_cron_secret — never in git).
do $$ begin perform cron.unschedule('r78-pnl-tick'); exception when others then null; end $$;
select cron.schedule('r78-pnl-tick', '20 5 * * 0-4', $cron$
  select net.http_post(
    url := 'https://szunbwkmldepkwpxojma.supabase.co/functions/v1/pnl-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'r70_anon_key'),
      'x-bhr-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'r70_cron_secret')),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 120000)
$cron$);
