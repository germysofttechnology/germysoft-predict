-- @requires-supabase-extensions (pg_cron, pg_net) : non exécutée par les tests locaux
-- ════════════════════════════════════════════════════════════════════
-- Phase 8 : tâches planifiées du direct, des e-mails et de la maintenance des alertes.
--  • gsp-live : toutes les 5 minutes, mais n'appelle le fournisseur que si un match
--    se joue (ou va commencer), après l'intervalle et dans le budget journalier fixés
--    dans Administration › Alertes et direct (10 min et 24 requêtes par défaut).
--  • gsp-notify-email : toutes les 10 minutes, seulement si des e-mails attendent.
--  • gsp-alerts-maintenance : chaque nuit à 03:50 UTC.
-- ════════════════════════════════════════════════════════════════════

create or replace function private.invoke_live_sync()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.live_sync_due() then
    return null;
  end if;
  return private.invoke_sports_sync('live');
end;
$$;
revoke all on function private.invoke_live_sync() from public, anon, authenticated, service_role;

create or replace function private.invoke_notify_email()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.notifications where email_status = 'pending') then
    return null;
  end if;
  return net.http_post(
    url := 'https://ndedvbemwwksrzvdsqzy.supabase.co/functions/v1/notify-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from private.app_secrets where name = 'cron_secret')
    ),
    body := '{"job": "dispatch"}'::jsonb,
    timeout_milliseconds := 120000
  );
end;
$$;
revoke all on function private.invoke_notify_email() from public, anon, authenticated, service_role;

select cron.schedule('gsp-live', '*/5 * * * *', $$select private.invoke_live_sync()$$);
select cron.schedule('gsp-notify-email', '*/10 * * * *', $$select private.invoke_notify_email()$$);
select cron.schedule('gsp-alerts-maintenance', '50 3 * * *', $$select private.run_alerts_maintenance()$$);

-- Notifications en temps réel (Supabase Realtime ; la RLS limite chaque abonné à ses propres lignes)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;
