-- @requires-supabase-extensions (pg_cron, pg_net) : non exécutée par les tests locaux
-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 3.3 : synchronisations automatiques.
-- Chaque tâche appelle l'Edge Function sports-sync. Tant qu'aucun fournisseur
-- n'est activé dans l'administration, la fonction s'arrête sans appel externe.
-- Cadences prévues pour tenir dans les offres gratuites (≈ 50 requêtes/jour).
-- ════════════════════════════════════════════════════════════════════

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function private.invoke_sports_sync(_job text, _payload jsonb default '{}'::jsonb)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := 'https://ndedvbemwwksrzvdsqzy.supabase.co/functions/v1/sports-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from private.app_secrets where name = 'cron_secret')
    ),
    body := jsonb_build_object('job', _job) || coalesce(_payload, '{}'::jsonb),
    timeout_milliseconds := 120000
  );
$$;
revoke all on function private.invoke_sports_sync(text, jsonb) from public, anon, authenticated, service_role;

-- Calendrier des 7 prochains jours : chaque nuit (03:10 UTC)
select cron.schedule('gsp-fixtures-daily', '10 3 * * *', $$select private.invoke_sports_sync('fixtures', '{"days": 7}')$$);
-- Classements : chaque nuit (03:40 UTC)
select cron.schedule('gsp-standings-daily', '40 3 * * *', $$select private.invoke_sports_sync('standings')$$);
-- Scores et statuts : toutes les 30 min de 10 h à 1 h (UTC)
select cron.schedule('gsp-results', '*/30 0,1,10-23 * * *', $$select private.invoke_sports_sync('results')$$);
-- Cotes : deux fois par jour (08:20 et 16:20 UTC)
select cron.schedule('gsp-odds', '20 8,16 * * *', $$select private.invoke_sports_sync('odds')$$);
