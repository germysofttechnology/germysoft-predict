-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 5 : GermySoft AI Orchestrator.
--  • Sorties validées des trois IA (OpenAI, Claude, DeepSeek) et journal
--    détaillé des appels (latence, jetons, coût, erreurs) ;
--  • contexte de match construit uniquement à partir des données en base ;
--  • réservation atomique : cache, analyse déjà en cours, quota journalier ;
--  • quota remboursé si aucune IA ne répond ;
--  • « connecté » seulement après une réponse réelle d'un fournisseur ;
--  • réglages par fournisseur et réglages globaux réservés aux administrateurs.
-- Les clés restent dans Supabase Secrets : rien ici n'en contient.
-- ════════════════════════════════════════════════════════════════════

-- ─── Distinction des analyses moteur / IA ────────────────────────────
alter table public.analysis_runs add column kind text not null default 'engine' check (kind in ('engine', 'ai'));
create index analysis_runs_match_kind_idx on public.analysis_runs (match_id, kind, created_at desc);

-- L'identité du demandeur n'est pas exposée aux autres utilisateurs
revoke select on public.analysis_runs from authenticated;
grant select (id, match_id, kind, status, engine_version, started_at, finished_at, error, created_at) on public.analysis_runs to authenticated;

-- ─── Sorties des IA ──────────────────────────────────────────────────
create table public.ai_outputs (
  id uuid primary key default gen_random_uuid(),
  analysis_run_id uuid not null references public.analysis_runs (id) on delete cascade,
  match_id uuid not null references public.matches (id) on delete cascade,
  provider text not null check (provider in ('openai', 'anthropic', 'deepseek')),
  model text not null,
  served_model text,
  prompt_version text not null,
  status text not null check (status in ('success', 'error')),
  -- Analyse validée (schéma JSON strict + contrôles métier) ; null en cas d'échec
  analysis jsonb,
  warnings jsonb not null default '[]'::jsonb,
  -- Message destiné aux utilisateurs ; le détail technique reste dans ai_calls (administrateurs)
  error text,
  error_kind text check (error_kind is null or error_kind in
    ('auth', 'rate_limit', 'timeout', 'unavailable', 'invalid_output', 'refused', 'bad_request', 'truncated', 'disabled', 'missing_config')),
  latency_ms integer,
  attempts smallint not null default 1,
  input_tokens integer,
  output_tokens integer,
  cost_usd numeric(10, 6),
  created_at timestamptz not null default now(),
  constraint ai_outputs_success_has_analysis check (status <> 'success' or analysis is not null)
);
create index ai_outputs_match_idx on public.ai_outputs (match_id, created_at desc);
create index ai_outputs_run_idx on public.ai_outputs (analysis_run_id);

-- ─── Journal des appels (administrateurs) ────────────────────────────
create table public.ai_calls (
  id bigint generated always as identity primary key,
  analysis_run_id uuid references public.analysis_runs (id) on delete set null,
  match_id uuid references public.matches (id) on delete set null,
  provider text not null check (provider in ('openai', 'anthropic', 'deepseek')),
  model text not null,
  served_model text,
  job text not null check (job in ('analyze', 'health')),
  trigger text not null check (trigger in ('user', 'cron', 'admin')),
  requested_by uuid references auth.users (id) on delete set null,
  attempt smallint not null default 1,
  status text not null check (status in ('success', 'error')),
  error_kind text,
  http_status integer,
  latency_ms integer,
  input_tokens integer,
  output_tokens integer,
  cost_usd numeric(10, 6),
  error text,
  created_at timestamptz not null default now()
);
create index ai_calls_created_idx on public.ai_calls (created_at desc);
create index ai_calls_provider_idx on public.ai_calls (provider, created_at desc);
create index ai_calls_run_idx on public.ai_calls (analysis_run_id);
create index ai_calls_match_idx on public.ai_calls (match_id);
create index ai_calls_requested_by_idx on public.ai_calls (requested_by);

-- ─── Réglages globaux de l'application (aucun secret) ────────────────
create table public.app_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  constraint app_settings_no_secret check (
    jsonb_typeof(value) <> 'object' or not (value ?| array['api_key', 'apiKey', 'secret', 'token', 'password'])
  )
);
create trigger app_settings_updated_at before update on public.app_settings
  for each row execute function public.set_updated_at();

insert into public.app_settings (key, value) values
  ('ai', '{"cacheHours": 6, "autoAnalyze": false, "autoMaxMatchesPerRun": 5, "autoHorizonHours": 30}');

-- Réglages par défaut des fournisseurs d'IA (modifiables dans l'administration)
update public.provider_status set model = 'gpt-6.1-terra',
       settings = '{"reasoning": "low", "maxOutputTokens": 2500, "timeoutSeconds": 60, "priceInputPerM": null, "priceOutputPerM": null}'
 where id = 'openai';
update public.provider_status set model = 'claude-sonnet-5-5',
       settings = '{"reasoning": "none", "maxOutputTokens": 2000, "timeoutSeconds": 60, "priceInputPerM": null, "priceOutputPerM": null}'
 where id = 'anthropic';
update public.provider_status set model = 'deepseek-flash',
       settings = '{"reasoning": "disabled", "maxOutputTokens": 2000, "timeoutSeconds": 60, "priceInputPerM": null, "priceOutputPerM": null}'
 where id = 'deepseek';
update public.provider_status
   set message = replace(message, 'puis lancez un test de connexion.', 'activez le fournisseur puis lancez un test de connexion.')
 where kind = 'ai' and state <> 'connected';

-- ─── Sécurité ────────────────────────────────────────────────────────
alter table public.ai_outputs enable row level security;
alter table public.ai_calls enable row level security;
alter table public.app_settings enable row level security;

revoke all on public.ai_outputs, public.ai_calls, public.app_settings from anon, authenticated;
grant select on public.ai_outputs, public.ai_calls, public.app_settings to authenticated;

create policy "ai_outputs_select_starter" on public.ai_outputs for select to authenticated
  using ((select private.plan_at_least('starter')));
create policy "ai_calls_select_admin" on public.ai_calls for select to authenticated
  using ((select private.is_admin()));
create policy "app_settings_select_auth" on public.app_settings for select to authenticated using (true);

-- ═══ Quotas : logique commune, utilisable pour un utilisateur donné ══
create or replace function private.consume_quota_for(_uid uuid, _metric text, _amount integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _limit integer;
  _used integer;
  _day date := (now() at time zone 'utc')::date;
begin
  if _uid is null then
    raise exception 'Authentification requise.' using errcode = '28000';
  end if;
  if _amount is null or _amount < 1 then
    raise exception 'Quantité invalide.' using errcode = '22023';
  end if;
  if exists (select 1 from public.responsible_gaming g where g.user_id = _uid and g.self_excluded_until > now()) then
    return jsonb_build_object('allowed', false, 'reason', 'self_excluded');
  end if;

  select (p.quotas ->> _metric)::integer into _limit
    from public.plans p where p.id = private._plan_of(_uid);
  if _limit is null then
    raise exception 'Quota inconnu : %', _metric using errcode = '22023';
  end if;
  if private._has_role(_uid, 'admin') then
    _limit := 2147483647;
  end if;

  -- Verrou de ligne : deux appels simultanés ne peuvent pas dépasser la limite
  insert into public.usage_counters (user_id, metric, period_start, used)
  values (_uid, _metric, _day, 0)
  on conflict (user_id, metric, period_start) do nothing;

  select used into _used from public.usage_counters
   where user_id = _uid and metric = _metric and period_start = _day
   for update;

  if _used + _amount > _limit then
    return jsonb_build_object('allowed', false, 'reason', 'quota_exceeded', 'used', _used, 'limit', _limit);
  end if;

  update public.usage_counters set used = used + _amount
   where user_id = _uid and metric = _metric and period_start = _day
  returning used into _used;

  return jsonb_build_object('allowed', true, 'used', _used, 'limit', _limit, 'remaining', _limit - _used);
end;
$$;
revoke all on function private.consume_quota_for(uuid, text, integer) from public, anon, authenticated, service_role;

create or replace function public.consume_quota(_metric text, _amount integer default 1)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$ select private.consume_quota_for((select auth.uid()), _metric, _amount); $$;

-- ═══ Contexte d'un match pour les IA (données en base uniquement) ════
create or replace function private.ai_recent_form(_team uuid, _before timestamptz, _limit integer default 5)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.f order by x.k desc), '[]'::jsonb)
    from (
      select p.kickoff_at as k,
             jsonb_build_object(
               'date', to_char(p.kickoff_at at time zone 'utc', 'YYYY-MM-DD'),
               'competition', c.name,
               'venue', case when p.home_team_id = _team then 'domicile' else 'extérieur' end,
               'opponent', case when p.home_team_id = _team then ta.name else th.name end,
               'score', p.home_score || '-' || p.away_score,
               'result', case when p.home_score = p.away_score then 'N'
                              when (p.home_score > p.away_score) = (p.home_team_id = _team) then 'V'
                              else 'D' end) as f
        from public.matches p
        join public.teams th on th.id = p.home_team_id
        join public.teams ta on ta.id = p.away_team_id
        join public.competitions c on c.id = p.competition_id
       where p.status = 'finished'
         and p.kickoff_at < _before
         and _team in (p.home_team_id, p.away_team_id)
         and p.home_score is not null and p.away_score is not null
       order by p.kickoff_at desc
       limit _limit
    ) x;
$$;

create or replace function private.ai_venue_record(_team uuid, _before timestamptz, _at_home boolean, _limit integer default 10)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when count(*) = 0 then null else jsonb_build_object(
           'matches', count(*),
           'won', count(*) filter (where gf > ga),
           'drawn', count(*) filter (where gf = ga),
           'lost', count(*) filter (where gf < ga),
           'goals_for', sum(gf),
           'goals_against', sum(ga)) end
    from (
      select case when _at_home then p.home_score else p.away_score end as gf,
             case when _at_home then p.away_score else p.home_score end as ga
        from public.matches p
       where p.status = 'finished'
         and p.kickoff_at < _before
         and (case when _at_home then p.home_team_id else p.away_team_id end) = _team
         and p.home_score is not null and p.away_score is not null
       order by p.kickoff_at desc
       limit _limit
    ) x;
$$;
revoke all on function private.ai_recent_form(uuid, timestamptz, integer) from public, anon, authenticated, service_role;
revoke all on function private.ai_venue_record(uuid, timestamptz, boolean, integer) from public, anon, authenticated, service_role;

create or replace function public.ai_match_context(_match_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m record;
  _season text;
  _engine jsonb;
  _standings jsonb;
  _table_size integer;
  _h2h jsonb;
  _odds jsonb;
  _ctx record;
begin
  select mt.*, c.name as comp_name, c.country as comp_country, c.kind as comp_kind,
         h.name as home_name, a.name as away_name
    into m
    from public.matches mt
    join public.competitions c on c.id = mt.competition_id
    join public.teams h on h.id = mt.home_team_id
    join public.teams a on a.id = mt.away_team_id
   where mt.id = _match_id;
  if m.id is null then
    return null;
  end if;

  -- Dernière sortie du moteur statistique (référence quantitative)
  select jsonb_build_object(
           'status', e.status,
           'computed_at', e.created_at,
           'engine_version', e.engine_version,
           'probabilities_1x2', e.probabilities,
           'uncertainty', e.uncertainty_level,
           'uncertainty_reasons', e.payload -> 'uncertainty' -> 'reasons',
           'expected_goals', e.payload -> 'expectedGoals',
           'over_2_5', (select x -> 'probability' from jsonb_array_elements(coalesce(e.payload -> 'markets', '[]'::jsonb)) x
                         where x ->> 'market' = 'OU_2.5' and x ->> 'selection' = 'over' limit 1),
           'btts_yes', (select x -> 'probability' from jsonb_array_elements(coalesce(e.payload -> 'markets', '[]'::jsonb)) x
                         where x ->> 'market' = 'BTTS' and x ->> 'selection' = 'yes' limit 1),
           'validated_on_history', e.payload -> 'context' -> 'validation' -> 'passed',
           'history_matches', e.payload -> 'context' -> 'historyMatches',
           'notes', e.payload -> 'reasons')
    into _engine
    from public.engine_outputs e
   where e.match_id = _match_id
   order by e.created_at desc
   limit 1;

  _season := coalesce(m.season, (select max(s.season) from public.standings s where s.competition_id = m.competition_id));
  select count(distinct s.team_id) into _table_size
    from public.standings s where s.competition_id = m.competition_id and s.season = _season;
  select coalesce(jsonb_agg(jsonb_build_object(
           'team', t.name,
           'side', case when s.team_id = m.home_team_id then 'domicile' else 'extérieur' end,
           'group', nullif(s.group_name, ''),
           'position', s.position, 'played', s.played, 'won', s.won, 'drawn', s.drawn, 'lost', s.lost,
           'goals_for', s.goals_for, 'goals_against', s.goals_against, 'points', s.points, 'form', s.form,
           'updated_at', s.updated_at) order by s.position), '[]'::jsonb)
    into _standings
    from public.standings s
    join public.teams t on t.id = s.team_id
   where s.competition_id = m.competition_id
     and s.season = _season
     and s.team_id in (m.home_team_id, m.away_team_id);

  select coalesce(jsonb_agg(x.f order by x.k desc), '[]'::jsonb)
    into _h2h
    from (
      select p.kickoff_at as k,
             jsonb_build_object('date', to_char(p.kickoff_at at time zone 'utc', 'YYYY-MM-DD'), 'home', th.name, 'away', ta.name,
                                'score', p.home_score || '-' || p.away_score) as f
        from public.matches p
        join public.teams th on th.id = p.home_team_id
        join public.teams ta on ta.id = p.away_team_id
       where p.status = 'finished'
         and p.kickoff_at < m.kickoff_at
         and p.home_score is not null and p.away_score is not null
         and ((p.home_team_id = m.home_team_id and p.away_team_id = m.away_team_id)
           or (p.home_team_id = m.away_team_id and p.away_team_id = m.home_team_id))
       order by p.kickoff_at desc
       limit 5
    ) x;

  -- Dernière cote de chaque bookmaker ; la synthèse (sans marge) est calculée par l'orchestrateur
  select coalesce(jsonb_agg(jsonb_build_object('market', o.market, 'selection', o.selection, 'bookmaker', o.bookmaker,
                                               'odds', o.odds, 'observed_at', o.observed_at)), '[]'::jsonb)
    into _odds
    from (
      select distinct on (os.bookmaker, os.market, os.selection) os.*
        from public.odds_snapshots os
       where os.match_id = _match_id and os.market in ('FT_1X2', 'OU_2.5', 'BTTS')
       order by os.bookmaker, os.market, os.selection, os.observed_at desc
    ) o;

  select injuries, lineups, source, fetched_at into _ctx from public.match_context where match_id = _match_id;

  return jsonb_build_object(
    'match', jsonb_build_object(
      'id', m.id, 'competition', m.comp_name, 'country', m.comp_country, 'competition_type', m.comp_kind,
      'season', m.season, 'round', m.round, 'kickoff_utc', m.kickoff_at, 'venue', m.venue, 'status', m.status,
      'home_team', m.home_name, 'away_team', m.away_name),
    'engine', _engine,
    'standings', jsonb_build_object('season', _season, 'teams_in_table', nullif(_table_size, 0), 'rows', _standings),
    'recent_form', jsonb_build_object(
      'home', private.ai_recent_form(m.home_team_id, m.kickoff_at),
      'away', private.ai_recent_form(m.away_team_id, m.kickoff_at)),
    'venue_record', jsonb_build_object(
      'home_team_at_home', private.ai_venue_record(m.home_team_id, m.kickoff_at, true),
      'away_team_away', private.ai_venue_record(m.away_team_id, m.kickoff_at, false)),
    'head_to_head', _h2h,
    'odds_rows', _odds,
    'absences', _ctx.injuries,
    'lineups', _ctx.lineups,
    'data_quality', m.data_quality
  );
end;
$$;

-- ═══ Réservation d'une analyse : cache, verrou, quota ════════════════
create or replace function public.ai_begin_analysis(_match_id uuid, _user uuid, _trigger text, _force boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m record;
  _settings jsonb := coalesce((select value from public.app_settings where key = 'ai'), '{}'::jsonb);
  _cache_hours numeric := least(48, greatest(0, coalesce((_settings ->> 'cacheHours')::numeric, 6)));
  _cached uuid;
  _quota jsonb := null;
  _run uuid;
begin
  if _trigger not in ('user', 'cron') then
    raise exception 'Déclencheur invalide : %', _trigger using errcode = '22023';
  end if;
  if _trigger = 'user' and _user is null then
    raise exception 'Utilisateur requis.' using errcode = '22023';
  end if;

  -- Un seul démarrage à la fois par rencontre
  perform pg_advisory_xact_lock(hashtextextended('ai-analysis:' || _match_id::text, 0));

  -- Analyse interrompue (fonction arrêtée avant l'enregistrement) : clôturée et quota rendu
  with stale as (
    update public.analysis_runs
       set status = 'failed', finished_at = now(), error = 'Analyse interrompue avant son terme.'
     where match_id = _match_id and kind = 'ai' and status = 'running' and started_at < now() - interval '10 minutes'
    returning requested_by, created_at
  )
  update public.usage_counters u set used = greatest(0, u.used - 1)
    from stale
   where u.user_id = stale.requested_by and u.metric = 'ai_analyses_per_day'
     and u.period_start = (stale.created_at at time zone 'utc')::date and u.used > 0;

  select id, kickoff_at, status into m from public.matches where id = _match_id;
  if m.id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if m.status <> 'scheduled' or m.kickoff_at <= now() + interval '2 minutes' then
    return jsonb_build_object('ok', false, 'reason', 'started');
  end if;

  if exists (select 1 from public.analysis_runs r
              where r.match_id = _match_id and r.kind = 'ai' and r.status = 'running' and r.started_at > now() - interval '4 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'running');
  end if;

  if not _force and _cache_hours > 0 then
    select r.id into _cached from public.analysis_runs r
     where r.match_id = _match_id and r.kind = 'ai' and r.status in ('done', 'partial')
       and r.created_at > now() - make_interval(secs => (_cache_hours * 3600)::double precision)
     order by r.created_at desc limit 1;
    if _cached is not null then
      return jsonb_build_object('ok', false, 'reason', 'cached', 'analysis_run_id', _cached);
    end if;
  end if;

  if _trigger = 'user' then
    _quota := private.consume_quota_for(_user, 'ai_analyses_per_day', 1);
    if not coalesce((_quota ->> 'allowed')::boolean, false) then
      return jsonb_build_object('ok', false, 'reason', _quota ->> 'reason', 'quota', _quota);
    end if;
  end if;

  insert into public.analysis_runs (match_id, requested_by, kind, status, started_at)
  values (_match_id, _user, 'ai', 'running', now())
  returning id into _run;

  return jsonb_build_object('ok', true, 'analysis_run_id', _run, 'quota', _quota);
end;
$$;

-- ═══ Enregistrement des résultats ════════════════════════════════════
create or replace function public.ai_finish_analysis(_run_id uuid, _prompt_version text, _outputs jsonb, _calls jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
  _kickoff timestamptz;
  o jsonb;
  c jsonb;
  a jsonb;
  _ok integer := 0;
  _n integer := 0;
  _status text;
  _models text;
  _err text;
  _refunded boolean := false;
begin
  select * into r from public.analysis_runs where id = _run_id for update;
  if r.id is null or r.kind <> 'ai' then
    raise exception 'Analyse IA inconnue.' using errcode = '22023';
  end if;
  if r.status <> 'running' then
    raise exception 'Analyse déjà clôturée.' using errcode = '22023';
  end if;
  select kickoff_at into _kickoff from public.matches where id = r.match_id;

  for o in select * from jsonb_array_elements(coalesce(_outputs, '[]'::jsonb)) loop
    _n := _n + 1;
    -- Une estimation n'est conservée que si elle a été produite avant le coup d'envoi
    if o ->> 'status' = 'success' and _kickoff > now() then
      a := o -> 'analysis';
      insert into public.ai_outputs (analysis_run_id, match_id, provider, model, served_model, prompt_version, status, analysis, warnings,
                                     latency_ms, attempts, input_tokens, output_tokens, cost_usd)
      values (_run_id, r.match_id, o ->> 'provider', o ->> 'model', o ->> 'served_model', _prompt_version, 'success', a,
              coalesce(o -> 'warnings', '[]'::jsonb), (o ->> 'latency_ms')::int, coalesce((o ->> 'attempts')::smallint, 1),
              (o ->> 'input_tokens')::int, (o ->> 'output_tokens')::int, (o ->> 'cost_usd')::numeric);

      insert into public.model_estimates (analysis_run_id, match_id, source, model, model_version, market, selection, probability,
                                          justification, favorable_factors, unfavorable_factors, uncertainties, data_used, latency_ms, cost_usd)
      select _run_id, r.match_id, o ->> 'provider', o ->> 'model', _prompt_version, s.market, s.selection, round(s.p, 5),
             a ->> 'summary', coalesce(a -> 'keyFactors', '[]'::jsonb), coalesce(a -> 'risks', '[]'::jsonb),
             coalesce(a -> 'missingData', '[]'::jsonb), coalesce(a -> 'dataUsed', '[]'::jsonb),
             (o ->> 'latency_ms')::int, (o ->> 'cost_usd')::numeric
        from (values
                ('FT_1X2', 'home', (a -> 'probabilities' ->> 'home')::numeric),
                ('FT_1X2', 'draw', (a -> 'probabilities' ->> 'draw')::numeric),
                ('FT_1X2', 'away', (a -> 'probabilities' ->> 'away')::numeric),
                ('OU_2.5', 'over', (a ->> 'over25')::numeric),
                ('OU_2.5', 'under', 1 - (a ->> 'over25')::numeric),
                ('BTTS', 'yes', (a ->> 'bttsYes')::numeric),
                ('BTTS', 'no', 1 - (a ->> 'bttsYes')::numeric)
             ) as s(market, selection, p)
       where s.p is not null and s.p between 0 and 1;
      _ok := _ok + 1;

      update public.provider_status
         set state = 'connected', last_checked_at = now(), last_latency_ms = (o ->> 'latency_ms')::int, last_error = null,
             message = format('Dernière analyse réussie (%s).', o ->> 'model')
       where id = o ->> 'provider';
    else
      _err := case when o ->> 'status' = 'success' then 'Coup d''envoi passé pendant l''analyse : estimation non conservée.'
                   else coalesce(o ->> 'error', 'Erreur inconnue.') end;
      insert into public.ai_outputs (analysis_run_id, match_id, provider, model, served_model, prompt_version, status, error, error_kind,
                                     latency_ms, attempts, input_tokens, output_tokens, cost_usd)
      values (_run_id, r.match_id, o ->> 'provider', o ->> 'model', o ->> 'served_model', _prompt_version, 'error', left(_err, 300),
              case when o ->> 'status' = 'success' then null else o ->> 'error_kind' end,
              (o ->> 'latency_ms')::int, coalesce((o ->> 'attempts')::smallint, 1),
              (o ->> 'input_tokens')::int, (o ->> 'output_tokens')::int, (o ->> 'cost_usd')::numeric);

      -- État du fournisseur : seule une panne d'accès ou de service le modifie
      update public.provider_status
         set state = case when o ->> 'error_kind' in ('auth', 'bad_request') then 'error'::public.provider_state
                          when o ->> 'error_kind' in ('timeout', 'unavailable', 'rate_limit') then 'unavailable'::public.provider_state
                          else state end,
             last_checked_at = case when o ->> 'error_kind' in ('auth', 'bad_request', 'timeout', 'unavailable', 'rate_limit') then now() else last_checked_at end,
             last_error = left(coalesce(o ->> 'error_detail', o ->> 'error'), 500)
       where id = o ->> 'provider' and o ->> 'error_kind' not in ('disabled', 'missing_config');
    end if;
  end loop;

  for c in select * from jsonb_array_elements(coalesce(_calls, '[]'::jsonb)) loop
    insert into public.ai_calls (analysis_run_id, match_id, provider, model, served_model, job, trigger, requested_by, attempt, status, error_kind,
                                 http_status, latency_ms, input_tokens, output_tokens, cost_usd, error)
    values (_run_id, r.match_id, c ->> 'provider', c ->> 'model', c ->> 'served_model', 'analyze',
            case when r.requested_by is null then 'cron' else 'user' end, r.requested_by,
            coalesce((c ->> 'attempt')::smallint, 1), c ->> 'status', c ->> 'error_kind', (c ->> 'http_status')::int,
            (c ->> 'latency_ms')::int, (c ->> 'input_tokens')::int, (c ->> 'output_tokens')::int, (c ->> 'cost_usd')::numeric,
            left(c ->> 'error', 1000));
  end loop;

  _status := case when _ok = 0 then 'failed' when _ok = _n then 'done' else 'partial' end;
  select string_agg(distinct x ->> 'provider', ', ') into _models
    from jsonb_array_elements(coalesce(_outputs, '[]'::jsonb)) x where x ->> 'status' = 'success';

  update public.analysis_runs
     set status = _status, finished_at = now(), engine_version = _prompt_version,
         error = case when _status = 'failed' then 'Aucune IA n''a fourni d''analyse valide.' end
   where id = _run_id;

  -- Aucune analyse obtenue : l'unité de quota est rendue
  if _ok = 0 and r.requested_by is not null then
    update public.usage_counters set used = greatest(0, used - 1)
     where user_id = r.requested_by and metric = 'ai_analyses_per_day'
       and period_start = (r.created_at at time zone 'utc')::date and used > 0;
    _refunded := found;
  end if;

  return jsonb_build_object('analysis_run_id', _run_id, 'status', _status, 'successes', _ok, 'outputs', _n,
                            'providers', coalesce(_models, ''), 'quota_refunded', _refunded);
end;
$$;

-- ═══ Test de connexion d'un fournisseur ══════════════════════════════
create or replace function public.ai_record_health(
  _provider text, _model text, _ok boolean, _model_available boolean, _latency_ms integer,
  _http_status integer, _error_kind text, _error text, _requested_by uuid, _trigger text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if _provider not in ('openai', 'anthropic', 'deepseek') then
    raise exception 'Fournisseur d''IA inconnu : %', _provider using errcode = '22023';
  end if;
  update public.provider_status
     set state = case
                   when _ok and _model_available then 'connected'::public.provider_state
                   when _ok then 'error'::public.provider_state
                   when _error_kind = 'missing_config' then 'missing_config'::public.provider_state
                   when _error_kind in ('auth', 'bad_request') then 'error'::public.provider_state
                   else 'unavailable'::public.provider_state end,
         last_checked_at = now(),
         last_latency_ms = _latency_ms,
         last_error = case when _ok and _model_available then null
                           when _ok then format('Le modèle « %s » n''est pas accessible avec cette clé.', _model)
                           else left(_error, 500) end,
         message = case
                     when _ok and _model_available then format('Connexion vérifiée : modèle %s accessible.', _model)
                     when _ok then format('Clé valide, mais le modèle « %s » n''est pas disponible : choisissez-en un autre.', _model)
                     when _error_kind = 'missing_config' then left(_error, 300)
                     else 'Le dernier test de connexion a échoué.' end
   where id = _provider;

  if coalesce(_error_kind, '') <> 'missing_config' then
    insert into public.ai_calls (provider, model, job, trigger, requested_by, status, error_kind, http_status, latency_ms, error)
    values (_provider, coalesce(_model, 'inconnu'), 'health', case when _trigger = 'cron' then 'cron' else 'admin' end, _requested_by,
            case when _ok and _model_available then 'success' else 'error' end, _error_kind, _http_status, _latency_ms,
            case when _ok and not _model_available then format('Modèle « %s » absent de la liste.', _model) else left(_error, 1000) end);
  end if;
end;
$$;

-- ═══ Administration ══════════════════════════════════════════════════
create or replace function public.admin_set_ai_provider(_provider text, _model text, _settings jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _row record;
  _next jsonb;
  _n numeric;
  _allowed text[];
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  select id, model, settings into _row from public.provider_status where id = _provider and kind = 'ai';
  if _row.id is null then
    raise exception 'Fournisseur d''IA inconnu : %', _provider using errcode = '22023';
  end if;
  if _model is null or _model !~ '^[A-Za-z0-9._:-]{2,80}$' then
    raise exception 'Identifiant de modèle invalide.' using errcode = '22023';
  end if;
  if _settings is null or jsonb_typeof(_settings) <> 'object' then
    raise exception 'Paramètres invalides.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(_settings) k
              where k not in ('reasoning', 'maxOutputTokens', 'timeoutSeconds', 'priceInputPerM', 'priceOutputPerM')) then
    raise exception 'Paramètre inconnu. Autorisés : reasoning, maxOutputTokens, timeoutSeconds, priceInputPerM, priceOutputPerM.' using errcode = '22023';
  end if;

  _allowed := case _provider when 'openai' then array['none', 'low', 'medium', 'high']
                             when 'anthropic' then array['none']
                             else array['disabled', 'low', 'high'] end;
  if _settings ? 'reasoning' and not ((_settings ->> 'reasoning') = any(_allowed)) then
    raise exception 'Niveau de raisonnement invalide pour ce fournisseur (%).', array_to_string(_allowed, ', ') using errcode = '22023';
  end if;
  if _settings ? 'maxOutputTokens' then
    _n := (_settings ->> 'maxOutputTokens')::numeric;
    if _n < 500 or _n > 8000 or _n <> trunc(_n) then raise exception 'Jetons de sortie : entier entre 500 et 8 000.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'timeoutSeconds' then
    _n := (_settings ->> 'timeoutSeconds')::numeric;
    if _n < 10 or _n > 120 or _n <> trunc(_n) then raise exception 'Délai maximal : entier entre 10 et 120 secondes.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'priceInputPerM' and jsonb_typeof(_settings -> 'priceInputPerM') <> 'null'
     and (jsonb_typeof(_settings -> 'priceInputPerM') <> 'number' or (_settings ->> 'priceInputPerM')::numeric < 0 or (_settings ->> 'priceInputPerM')::numeric > 1000) then
    raise exception 'Tarif d''entrée : nombre entre 0 et 1 000 USD par million de jetons, ou vide.' using errcode = '22023';
  end if;
  if _settings ? 'priceOutputPerM' and jsonb_typeof(_settings -> 'priceOutputPerM') <> 'null'
     and (jsonb_typeof(_settings -> 'priceOutputPerM') <> 'number' or (_settings ->> 'priceOutputPerM')::numeric < 0 or (_settings ->> 'priceOutputPerM')::numeric > 1000) then
    raise exception 'Tarif de sortie : nombre entre 0 et 1 000 USD par million de jetons, ou vide.' using errcode = '22023';
  end if;

  _next := coalesce(_row.settings, '{}'::jsonb) || _settings;
  update public.provider_status
     set model = _model,
         settings = _next,
         -- Nouveau modèle : la connexion doit être vérifiée à nouveau avant d'être affichée
         state = case when _row.model is distinct from _model and state = 'connected' then 'missing_config'::public.provider_state else state end,
         message = case when _row.model is distinct from _model then 'Modèle modifié : lancez un test de connexion.' else message end
   where id = _provider;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'ai.provider.settings', 'provider', _provider,
          jsonb_build_object('before', jsonb_build_object('model', _row.model, 'settings', _row.settings),
                             'after', jsonb_build_object('model', _model, 'settings', _next)));
  return jsonb_build_object('model', _model, 'settings', _next);
end;
$$;

create or replace function public.admin_set_ai_settings(_settings jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _current jsonb;
  _next jsonb;
  _n numeric;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if _settings is null or jsonb_typeof(_settings) <> 'object' then
    raise exception 'Paramètres invalides.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(_settings) k where k not in ('cacheHours', 'autoAnalyze', 'autoMaxMatchesPerRun', 'autoHorizonHours')) then
    raise exception 'Paramètre inconnu. Autorisés : cacheHours, autoAnalyze, autoMaxMatchesPerRun, autoHorizonHours.' using errcode = '22023';
  end if;
  if _settings ? 'cacheHours' then
    _n := (_settings ->> 'cacheHours')::numeric;
    if _n < 0 or _n > 48 then raise exception 'Durée du cache : entre 0 et 48 heures.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'autoAnalyze' and jsonb_typeof(_settings -> 'autoAnalyze') <> 'boolean' then
    raise exception 'Analyse automatique : vrai ou faux.' using errcode = '22023';
  end if;
  if _settings ? 'autoMaxMatchesPerRun' then
    _n := (_settings ->> 'autoMaxMatchesPerRun')::numeric;
    if _n < 1 or _n > 20 or _n <> trunc(_n) then raise exception 'Rencontres par exécution : entier entre 1 et 20.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'autoHorizonHours' then
    _n := (_settings ->> 'autoHorizonHours')::numeric;
    if _n < 6 or _n > 72 or _n <> trunc(_n) then raise exception 'Horizon : entier entre 6 et 72 heures.' using errcode = '22023'; end if;
  end if;

  select value into _current from public.app_settings where key = 'ai';
  _next := coalesce(_current, '{}'::jsonb) || _settings;
  insert into public.app_settings (key, value) values ('ai', _next)
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'ai.settings', 'app_settings', 'ai', jsonb_build_object('before', _current, 'after', _next));
  return _next;
end;
$$;

-- ─── Droits d'exécution ──────────────────────────────────────────────
revoke execute on function public.ai_match_context(uuid) from public, anon, authenticated;
revoke execute on function public.ai_begin_analysis(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke execute on function public.ai_finish_analysis(uuid, text, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.ai_record_health(text, text, boolean, boolean, integer, integer, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.ai_match_context(uuid) to service_role;
grant execute on function public.ai_begin_analysis(uuid, uuid, text, boolean) to service_role;
grant execute on function public.ai_finish_analysis(uuid, text, jsonb, jsonb) to service_role;
grant execute on function public.ai_record_health(text, text, boolean, boolean, integer, integer, text, text, uuid, text) to service_role;

revoke execute on function public.admin_set_ai_provider(text, text, jsonb) from public, anon;
revoke execute on function public.admin_set_ai_settings(jsonb) from public, anon;
grant execute on function public.admin_set_ai_provider(text, text, jsonb) to authenticated;
grant execute on function public.admin_set_ai_settings(jsonb) to authenticated;

revoke execute on function public.consume_quota(text, integer) from public, anon;
grant execute on function public.consume_quota(text, integer) to authenticated;
