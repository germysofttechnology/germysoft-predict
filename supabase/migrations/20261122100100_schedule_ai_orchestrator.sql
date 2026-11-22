-- @requires-supabase-extensions (pg_cron, pg_net) : non exécutée par les tests locaux
-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 5 : tâches planifiées de l'orchestrateur IA.
--  • Test de connexion quotidien des fournisseurs activés (liste des modèles :
--    aucun jeton consommé) ;
--  • analyses automatiques : désactivées par défaut. Une fois activées par un
--    administrateur, une requête par rencontre (sous la limite d'exécution d'une
--    Edge Function), plafonnée par exécution pour maîtriser les coûts.
-- ════════════════════════════════════════════════════════════════════

create or replace function private.invoke_ai_orchestrator(_body jsonb)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := 'https://ndedvbemwwksrzvdsqzy.supabase.co/functions/v1/ai-orchestrator',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from private.app_secrets where name = 'cron_secret')
    ),
    body := _body,
    timeout_milliseconds := 150000
  );
$$;

create or replace function private.run_ai_auto()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  _s jsonb := coalesce((select value from public.app_settings where key = 'ai'), '{}'::jsonb);
  _cache numeric := least(48, greatest(0, coalesce((_s ->> 'cacheHours')::numeric, 6)));
  _horizon integer := least(72, greatest(6, coalesce((_s ->> 'autoHorizonHours')::int, 30)));
  _max integer := least(20, greatest(1, coalesce((_s ->> 'autoMaxMatchesPerRun')::int, 5)));
  _id uuid;
  _n integer := 0;
begin
  if not coalesce((_s ->> 'autoAnalyze')::boolean, false) then
    return 0;
  end if;
  if not exists (select 1 from public.provider_status where kind = 'ai' and enabled) then
    return 0;
  end if;
  for _id in
    select m.id
      from public.matches m
     where m.status = 'scheduled'
       and m.kickoff_at > now() + interval '30 minutes'
       and m.kickoff_at <= now() + make_interval(hours => _horizon)
       -- Seulement les rencontres pour lesquelles le moteur a publié une estimation
       and exists (select 1 from public.latest_engine_outputs e where e.match_id = m.id and e.status = 'published')
       and not exists (select 1 from public.analysis_runs r
                        where r.match_id = m.id and r.kind = 'ai' and r.status in ('done', 'partial', 'running')
                          and r.created_at > now() - make_interval(secs => greatest(_cache, 1) * 3600))
     order by m.kickoff_at
     limit _max
  loop
    perform private.invoke_ai_orchestrator(jsonb_build_object('job', 'analyze', 'match_id', _id));
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;

revoke all on function private.invoke_ai_orchestrator(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.run_ai_auto() from public, anon, authenticated, service_role;

-- Test de connexion des fournisseurs activés : chaque jour à 05:05 UTC
select cron.schedule('gsp-ai-health', '5 5 * * *', $$select private.invoke_ai_orchestrator('{"job": "health"}'::jsonb)$$);
-- Analyses automatiques (si activées) : 35 min après chaque exécution du moteur
select cron.schedule('gsp-ai-auto', '50 4,10,16 * * *', $$select private.run_ai_auto()$$);
