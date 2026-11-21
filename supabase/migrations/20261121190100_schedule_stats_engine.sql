-- @requires-supabase-extensions (pg_cron, pg_net) : non exécutée par les tests locaux
-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 4 : exécutions planifiées du moteur.
-- Une requête par compétition ayant des rencontres à venir : chaque appel
-- reste sous la limite de calcul d'une Edge Function. Le moteur n'appelle
-- aucun service externe (aucun quota consommé).
-- ════════════════════════════════════════════════════════════════════

create or replace function private.invoke_stats_engine(_competition_code text)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := 'https://ndedvbemwwksrzvdsqzy.supabase.co/functions/v1/stats-engine',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from private.app_secrets where name = 'cron_secret')
    ),
    body := jsonb_build_object('job', 'run', 'competition', _competition_code),
    timeout_milliseconds := 60000
  );
$$;

create or replace function private.run_stats_engine_all()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  _code text;
  _n integer := 0;
  _horizon integer := coalesce((select (settings ->> 'horizonDays')::int from public.provider_status where id = 'germysoft-stats'), 4);
begin
  for _code in
    select distinct c.code
      from public.matches m
      join public.competitions c on c.id = m.competition_id
     where m.status = 'scheduled'
       and m.kickoff_at > now()
       and m.kickoff_at <= now() + make_interval(days => greatest(1, least(_horizon, 7)))
  loop
    perform private.invoke_stats_engine(_code);
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;

revoke all on function private.invoke_stats_engine(text) from public, anon, authenticated, service_role;
revoke all on function private.run_stats_engine_all() from public, anon, authenticated, service_role;

-- Historique des saisons (apprentissage) : 2 compétitions par nuit, à tour de rôle (02:40 UTC)
select cron.schedule('gsp-history', '40 2 * * *', $$select private.invoke_sports_sync('history', '{"limit": 2}')$$);

-- Après le calendrier et les classements (04:15), après les cotes (10:15) et en fin d'après-midi (16:15), UTC
select cron.schedule('gsp-stats-engine', '15 4,10,16 * * *', $$select private.run_stats_engine_all()$$);
