-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 4 : moteur statistique.
--  • Registre des modèles (engine_models) : modèles intégrés et, plus tard,
--    modèles entraînés dont les coefficients sont stockés ici.
--  • Exécutions (engine_runs) avec contrôle qualité, validation hors
--    échantillon et paramètres estimés : publiés en toute transparence.
--  • Sorties par rencontre (engine_outputs) : marchés, matrice des scores,
--    simulations, incertitude, comparaison des modèles.
--  • RPC réservées au service : engine_training_data, ingest_engine_run.
--  • Prédictions immuables : un nouveau jeu n'est enregistré que si les
--    probabilités 1X2 ont bougé d'au moins 2 points depuis le précédent.
-- ════════════════════════════════════════════════════════════════════

-- Historique importé pour l'apprentissage (rotation des imports planifiés)
alter table public.competitions add column history_synced_at timestamptz;

-- ─── Registre des modèles ───────────────────────────────────────────
create table public.engine_models (
  id text primary key,
  label text not null,
  family text not null,
  description text not null,
  kind text not null default 'built-in' check (kind in ('built-in', 'trained')),
  version text not null,
  -- Les composants de post-traitement (calibration, Monte-Carlo) ne se désactivent pas
  toggleable boolean not null default true,
  enabled boolean not null default true,
  -- Coefficients d'un modèle entraîné (jamais de secret ici)
  parameters jsonb not null default '{}'::jsonb,
  sort_order smallint not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint engine_models_enabled_if_fixed check (toggleable or enabled)
);
create trigger engine_models_updated_at before update on public.engine_models
  for each row execute function public.set_updated_at();

insert into public.engine_models (id, label, family, description, version, toggleable, sort_order) values
  ('poisson', 'Poisson bayésien', 'Modèle de buts',
   'Forces offensives et défensives avec a priori Gamma et pondération temporelle ; scores indépendants.', 'gs-engine-4.0.0', true, 10),
  ('dixon-coles', 'Dixon-Coles', 'Modèle de buts',
   'Même modèle de buts, avec la correction des scores serrés (0-0, 1-0, 0-1, 1-1) estimée sur l''historique.', 'gs-engine-4.0.0', true, 20),
  ('elo-logistic', 'Elo + régression logistique', 'Classement',
   'Notes Elo chronologiques (écart de buts pris en compte), converties en 1X2 par une régression logistique ordinale.', 'gs-engine-4.0.0', true, 30),
  ('gradient-boosting', 'Gradient boosting', 'Apprentissage automatique',
   'Souches de décision sur l''Elo et la forme récente ; nombre d''itérations choisi par arrêt précoce.', 'gs-engine-4.0.0', true, 40),
  ('calibration', 'Calibration', 'Post-traitement',
   'Mise à l''échelle par température de l''ensemble, ajustée hors échantillon.', 'gs-engine-4.0.0', false, 50),
  ('monte-carlo', 'Monte-Carlo', 'Simulation',
   '10 000 à 100 000 tirages avec incertitude sur les forces des équipes.', 'gs-engine-4.0.0', false, 60);

-- ─── Exécutions du moteur (une par compétition) ─────────────────────
create table public.engine_runs (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.competitions (id) on delete cascade,
  engine_version text not null,
  status text not null check (status in ('success', 'partial', 'failed', 'skipped')),
  trigger text not null default 'cron' check (trigger in ('cron', 'manual')),
  requested_by uuid references auth.users (id) on delete set null,
  settings jsonb not null default '{}'::jsonb,
  quality jsonb not null default '{}'::jsonb,
  validation jsonb not null default '{}'::jsonb,
  parameters jsonb,
  timings jsonb not null default '{}'::jsonb,
  fixtures_total integer not null default 0,
  fixtures_published integer not null default 0,
  predictions_inserted integer not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index engine_runs_competition_idx on public.engine_runs (competition_id, created_at desc);
create index engine_runs_created_idx on public.engine_runs (created_at desc);
create index engine_runs_requested_by_idx on public.engine_runs (requested_by);

-- ─── Sorties par rencontre ──────────────────────────────────────────
create table public.engine_outputs (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  engine_run_id uuid not null references public.engine_runs (id) on delete cascade,
  analysis_run_id uuid references public.analysis_runs (id) on delete set null,
  engine_version text not null,
  status text not null check (status in ('published', 'insufficient_data', 'not_validated')),
  -- { home, draw, away } : null si la rencontre n'est pas publiée
  probabilities jsonb,
  uncertainty_level text check (uncertainty_level is null or uncertainty_level in ('faible', 'modérée', 'élevée')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint engine_outputs_published_has_probabilities check (status <> 'published' or probabilities is not null)
);
create index engine_outputs_match_idx on public.engine_outputs (match_id, created_at desc);
create index engine_outputs_run_idx on public.engine_outputs (engine_run_id);
create index engine_outputs_analysis_idx on public.engine_outputs (analysis_run_id);

-- Dernière sortie de chaque rencontre (droits de l'appelant appliqués)
create view public.latest_engine_outputs with (security_invoker = true) as
  select distinct on (match_id) *
    from public.engine_outputs
   order by match_id, created_at desc;

-- ─── Droits et RLS ──────────────────────────────────────────────────
alter table public.engine_models enable row level security;
alter table public.engine_runs enable row level security;
alter table public.engine_outputs enable row level security;

revoke all on public.engine_models, public.engine_runs, public.engine_outputs, public.latest_engine_outputs from anon, authenticated;
grant select on public.engine_models, public.engine_runs, public.engine_outputs, public.latest_engine_outputs to authenticated;

-- Transparence : les connectés voient les modèles, leurs scores de validation et les sorties publiées
create policy "engine_models_select_auth" on public.engine_models for select to authenticated using (true);
create policy "engine_runs_select_auth" on public.engine_runs for select to authenticated using (true);
create policy "engine_outputs_select_auth" on public.engine_outputs for select to authenticated using (true);

-- ─── Paramètres par défaut du moteur ────────────────────────────────
update public.provider_status
   set settings = '{"simulations": 10000, "halfLifeDays": 180, "minTeamMatches": 6, "priorMatches": 4, "horizonDays": 4}'::jsonb,
       role = 'Poisson bayésien, Dixon-Coles, Elo, régression logistique, gradient boosting, Monte-Carlo',
       model = 'gs-engine-4.0.0',
       enabled = true,
       state = case when state = 'connected' then state else 'missing_config' end,
       message = 'En attente de la première exécution sur des données réelles.'
 where id = 'germysoft-stats';

-- ─── Données d'entraînement (service uniquement) ────────────────────
create or replace function public.engine_training_data(_competition_code text, _horizon_days integer default 4, _history_days integer default 800)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  _comp record;
  _fixture_ids uuid[];
begin
  select id, code, name into _comp from public.competitions where code = _competition_code;
  if _comp.id is null then
    raise exception 'Compétition inconnue : %', _competition_code using errcode = '22023';
  end if;

  select coalesce(array_agg(id), array[]::uuid[]) into _fixture_ids
    from public.matches
   where competition_id = _comp.id
     and status = 'scheduled'
     and kickoff_at > now()
     and kickoff_at <= now() + make_interval(days => greatest(1, least(coalesce(_horizon_days, 4), 14)));

  return jsonb_build_object(
    'competition', jsonb_build_object('id', _comp.id, 'code', _comp.code, 'name', _comp.name),
    'settings', (select settings from public.provider_status where id = 'germysoft-stats'),
    'models', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'enabled', enabled, 'label', label, 'parameters', parameters) order by sort_order), '[]'::jsonb)
                 from public.engine_models),
    -- [id, coup d'envoi (ms), domicile, extérieur, buts dom., buts ext.]
    'history', (select coalesce(jsonb_agg(jsonb_build_array(m.id, (extract(epoch from m.kickoff_at) * 1000)::bigint, m.home_team_id, m.away_team_id, m.home_score, m.away_score)
                                          order by m.kickoff_at), '[]'::jsonb)
                  from public.matches m
                 where m.competition_id = _comp.id
                   and m.status = 'finished'
                   and m.home_score is not null and m.away_score is not null
                   and m.kickoff_at < now()
                   and m.kickoff_at >= now() - make_interval(days => greatest(30, least(coalesce(_history_days, 800), 3000)))),
    'fixtures', (select coalesce(jsonb_agg(jsonb_build_object(
                     'id', m.id, 'kickoff', (extract(epoch from m.kickoff_at) * 1000)::bigint,
                     'home', m.home_team_id, 'away', m.away_team_id, 'home_name', th.name, 'away_name', ta.name,
                     'data_quality', nullif(m.data_quality ->> 'score', '')::int) order by m.kickoff_at), '[]'::jsonb)
                   from public.matches m
                   join public.teams th on th.id = m.home_team_id
                   join public.teams ta on ta.id = m.away_team_id
                  where m.id = any(_fixture_ids)),
    -- Dernière cote de chaque bookmaker et sélection (72 h)
    'odds', (select coalesce(jsonb_agg(jsonb_build_object('match_id', o.match_id, 'market', o.market, 'selection', o.selection,
                                                         'bookmaker', o.bookmaker, 'odds', o.odds, 'observed_at', o.observed_at)), '[]'::jsonb)
               from (select distinct on (os.match_id, os.market, os.selection, os.bookmaker) os.match_id, os.market, os.selection, os.bookmaker, os.odds, os.observed_at
                       from public.odds_snapshots os
                      where os.match_id = any(_fixture_ids)
                        and os.market in ('FT_1X2', 'DNB', 'OU_1.5', 'OU_2.5', 'OU_3.5', 'BTTS')
                        and os.observed_at > now() - interval '72 hours'
                      order by os.match_id, os.market, os.selection, os.bookmaker, os.observed_at desc) o)
  );
end;
$$;

-- ─── Enregistrement d'une exécution (service uniquement) ────────────
create or replace function public.ingest_engine_run(
  _competition_code text,
  _trigger text,
  _requested_by uuid,
  _run jsonb,
  _outputs jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  _comp uuid;
  _run_id uuid;
  _analysis uuid;
  _status text := coalesce(_run ->> 'status', 'failed');
  _engine text := coalesce(_run ->> 'engineVersion', 'inconnu');
  o jsonb;
  p jsonb;
  e jsonb;
  _match record;
  _prev jsonb;
  _changed boolean;
  _outputs_count integer := 0;
  _inserted integer := 0;
  _skipped integer := 0;
  _published integer := 0;
begin
  select id into _comp from public.competitions where code = _competition_code;
  if _comp is null then
    raise exception 'Compétition inconnue : %', _competition_code using errcode = '22023';
  end if;
  if _status not in ('success', 'partial', 'failed', 'skipped') then
    raise exception 'Statut d''exécution invalide : %', _status using errcode = '22023';
  end if;

  insert into public.engine_runs (competition_id, engine_version, status, trigger, requested_by, settings, quality, validation,
                                  parameters, timings, fixtures_total, fixtures_published, error)
  values (_comp, _engine, _status, case when _trigger = 'manual' then 'manual' else 'cron' end, _requested_by,
          coalesce(_run -> 'settings', '{}'::jsonb), coalesce(_run -> 'quality', '{}'::jsonb), coalesce(_run -> 'validation', '{}'::jsonb),
          _run -> 'parameters', coalesce(_run -> 'timings', '{}'::jsonb),
          coalesce((_run ->> 'fixturesTotal')::int, 0), coalesce((_run ->> 'fixturesPublished')::int, 0), _run ->> 'error')
  returning id into _run_id;

  for o in select * from jsonb_array_elements(coalesce(_outputs, '[]'::jsonb)) loop
    select id, kickoff_at, status into _match from public.matches where id = (o ->> 'match_id')::uuid and competition_id = _comp;
    -- Rencontre inconnue, d'une autre compétition ou déjà commencée : rien n'est enregistré
    if _match.id is null or _match.kickoff_at <= now() or _match.status <> 'scheduled' then
      _skipped := _skipped + 1;
      continue;
    end if;

    insert into public.analysis_runs (match_id, requested_by, status, engine_version, started_at, finished_at, error)
    values (_match.id, _requested_by, case when o ->> 'status' = 'published' then 'done' else 'partial' end, _engine, now(), now(),
            case when o ->> 'status' = 'published' then null else left(o ->> 'reason', 500) end)
    returning id into _analysis;

    insert into public.engine_outputs (match_id, engine_run_id, analysis_run_id, engine_version, status, probabilities, uncertainty_level, payload)
    values (_match.id, _run_id, _analysis, _engine, o ->> 'status',
            case when o ->> 'status' = 'published' then o -> 'probabilities' end,
            o ->> 'uncertainty_level', coalesce(o -> 'payload', '{}'::jsonb));
    _outputs_count := _outputs_count + 1;

    if o ->> 'status' <> 'published' then
      continue;
    end if;
    _published := _published + 1;

    -- Estimations de chaque sous-modèle (comparaison et futur consensus)
    for e in select * from jsonb_array_elements(coalesce(o -> 'model_estimates', '[]'::jsonb)) loop
      insert into public.model_estimates (analysis_run_id, match_id, source, model, model_version, market, selection, probability, data_used, uncertainties)
      values (_analysis, _match.id, 'germysoft-stats', e ->> 'model', _engine, e ->> 'market', e ->> 'selection', round((e ->> 'probability')::numeric, 5),
              '["Historique des résultats de la compétition"]'::jsonb, coalesce(o -> 'payload' -> 'uncertainty' -> 'reasons', '[]'::jsonb));
    end loop;

    -- Déduplication : nouveau jeu de prédictions seulement si le 1X2 a bougé d'au moins 2 points
    select jsonb_object_agg(selection, probability) into _prev
      from (select distinct on (selection) selection, probability
              from public.predictions
             where match_id = _match.id and market = 'FT_1X2' and 'germysoft-stats' = any(models_used)
             order by selection, created_at desc) s;
    _changed := _prev is null or exists (
      select 1 from jsonb_array_elements(coalesce(o -> 'predictions', '[]'::jsonb)) x
       where x ->> 'market' = 'FT_1X2'
         and (_prev ->> (x ->> 'selection') is null or abs((x ->> 'probability')::numeric - (_prev ->> (x ->> 'selection'))::numeric) >= 0.02));
    if not _changed then
      continue;
    end if;

    for p in select * from jsonb_array_elements(coalesce(o -> 'predictions', '[]'::jsonb)) loop
      insert into public.predictions (match_id, market, selection, probability, odds_observed, bookmaker, market_probability, expected_value,
                                      consensus, models_used, engine_version, inputs_snapshot, data_quality_score, analysis_run_id)
      values (_match.id, p ->> 'market', p ->> 'selection', round((p ->> 'probability')::numeric, 5),
              nullif(p ->> 'odds_observed', '')::numeric, p ->> 'bookmaker',
              round(nullif(p ->> 'market_probability', '')::numeric, 5), round(nullif(p ->> 'expected_value', '')::numeric, 5),
              coalesce(o -> 'consensus', '{}'::jsonb), array['germysoft-stats'], _engine,
              coalesce(o -> 'inputs_snapshot', '{}'::jsonb), nullif(o ->> 'data_quality', '')::smallint, _analysis);
      _inserted := _inserted + 1;
    end loop;
  end loop;

  update public.engine_runs set predictions_inserted = _inserted where id = _run_id;

  -- « Connecté » uniquement après une exécution réelle sur des données réelles
  if _status in ('success', 'partial') and coalesce((_run -> 'quality' ->> 'kept')::int, 0) > 0 then
    update public.provider_status
       set state = 'connected', last_checked_at = now(), last_error = null,
           last_latency_ms = nullif(_run -> 'timings' ->> 'total', '')::int,
           message = format('Dernière exécution (%s) : %s/%s rencontres publiées.', _competition_code,
                            coalesce(_run ->> 'fixturesPublished', '0'), coalesce(_run ->> 'fixturesTotal', '0'))
     where id = 'germysoft-stats';
  elsif _status = 'failed' then
    update public.provider_status
       set state = 'error', last_checked_at = now(), last_error = left(coalesce(_run ->> 'error', 'Erreur inconnue'), 500)
     where id = 'germysoft-stats';
  end if;

  return jsonb_build_object('run_id', _run_id, 'outputs', _outputs_count, 'published', _published, 'predictions', _inserted, 'skipped', _skipped);
end;
$$;

-- ─── Administration du moteur ───────────────────────────────────────
create or replace function public.admin_set_engine_settings(_settings jsonb)
returns jsonb
language plpgsql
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
  if exists (select 1 from jsonb_object_keys(_settings) k where k not in ('simulations', 'halfLifeDays', 'minTeamMatches', 'priorMatches', 'horizonDays')) then
    raise exception 'Paramètre inconnu. Autorisés : simulations, halfLifeDays, minTeamMatches, priorMatches, horizonDays.' using errcode = '22023';
  end if;
  if _settings ? 'simulations' and (_settings ->> 'simulations') not in ('10000', '50000', '100000') then
    raise exception 'Nombre de simulations : 10 000, 50 000 ou 100 000.' using errcode = '22023';
  end if;
  if _settings ? 'halfLifeDays' then
    _n := (_settings ->> 'halfLifeDays')::numeric;
    if _n < 30 or _n > 1000 then raise exception 'Demi-vie : entre 30 et 1 000 jours.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'minTeamMatches' then
    _n := (_settings ->> 'minTeamMatches')::numeric;
    if _n < 3 or _n > 30 or _n <> trunc(_n) then raise exception 'Matchs minimum par équipe : entier entre 3 et 30.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'priorMatches' then
    _n := (_settings ->> 'priorMatches')::numeric;
    if _n < 0.5 or _n > 20 then raise exception 'Force de l''a priori : entre 0,5 et 20 matchs.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'horizonDays' then
    _n := (_settings ->> 'horizonDays')::numeric;
    if _n < 1 or _n > 7 or _n <> trunc(_n) then raise exception 'Horizon : entier entre 1 et 7 jours.' using errcode = '22023'; end if;
  end if;

  select settings into _current from public.provider_status where id = 'germysoft-stats';
  _next := coalesce(_current, '{}'::jsonb) || _settings;
  update public.provider_status set settings = _next where id = 'germysoft-stats';
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'engine.settings', 'provider', 'germysoft-stats', jsonb_build_object('before', _current, 'after', _next));
  return _next;
end;
$$;

create or replace function public.admin_set_engine_model(_id text, _enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  _model record;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  select id, toggleable into _model from public.engine_models where id = _id;
  if _model.id is null then
    raise exception 'Modèle inconnu : %', _id using errcode = '22023';
  end if;
  if not _model.toggleable then
    raise exception 'Ce composant ne peut pas être désactivé.' using errcode = '22023';
  end if;
  if not _enabled and not exists (select 1 from public.engine_models where toggleable and enabled and id <> _id) then
    raise exception 'Au moins un modèle doit rester actif.' using errcode = '22023';
  end if;
  update public.engine_models set enabled = _enabled where id = _id;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), case when _enabled then 'engine.model.enable' else 'engine.model.disable' end, 'engine_model', _id, '{}'::jsonb);
end;
$$;

revoke execute on function public.engine_training_data(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.ingest_engine_run(text, text, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.engine_training_data(text, integer, integer) to service_role;
grant execute on function public.ingest_engine_run(text, text, uuid, jsonb, jsonb) to service_role;

revoke execute on function public.admin_set_engine_settings(jsonb) from public, anon;
revoke execute on function public.admin_set_engine_model(text, boolean) from public, anon;
grant execute on function public.admin_set_engine_settings(jsonb) to authenticated;
grant execute on function public.admin_set_engine_model(text, boolean) to authenticated;
