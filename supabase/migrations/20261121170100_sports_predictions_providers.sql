-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 2.2 : référentiel sportif multi-sports,
-- cotes, analyses, prédictions immuables, fournisseurs, favoris,
-- notifications.
-- Les données sportives sont écrites uniquement par les Edge Functions
-- (service_role) à partir des fournisseurs réels : aucune politique
-- d'écriture n'est ouverte aux clients.
-- ════════════════════════════════════════════════════════════════════

create type public.match_status as enum ('scheduled', 'live', 'finished', 'postponed', 'cancelled', 'abandoned');
create type public.prediction_status as enum ('pending', 'won', 'lost', 'void', 'unsettled');
create type public.provider_state as enum ('connected', 'unavailable', 'error', 'missing_config', 'disabled');
create type public.notification_kind as enum ('odds', 'analysis', 'system', 'account');

-- ─── Sports ──────────────────────────────────────────────────────────
create table public.sports (
  id text primary key check (id ~ '^[a-z]+$'),
  name text not null,
  active boolean not null default false,
  sort_order smallint not null default 100
);

-- ─── Marchés (propres à chaque sport) ────────────────────────────────
create table public.markets (
  code text primary key,
  sport_id text not null references public.sports (id),
  name text not null,
  category text not null,
  selections text[] not null,
  active boolean not null default true,
  sort_order smallint not null default 100
);
create index markets_sport_idx on public.markets (sport_id);

-- ─── Compétitions ────────────────────────────────────────────────────
create table public.competitions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  sport_id text not null references public.sports (id),
  name text not null,
  country text,
  kind text not null check (kind in ('league', 'cup', 'international')),
  priority smallint not null default 100,
  active boolean not null default true,
  -- Identifiants chez les fournisseurs, renseignés lors de la synchronisation (Phase 3)
  provider_refs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index competitions_sport_idx on public.competitions (sport_id);
create trigger competitions_updated_at before update on public.competitions
  for each row execute function public.set_updated_at();

-- ─── Équipes ─────────────────────────────────────────────────────────
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  sport_id text not null references public.sports (id),
  name text not null,
  short_name text,
  country text,
  logo_url text,
  provider_refs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index teams_sport_idx on public.teams (sport_id);
create index teams_name_idx on public.teams (lower(name));
create trigger teams_updated_at before update on public.teams
  for each row execute function public.set_updated_at();

-- ─── Matchs ──────────────────────────────────────────────────────────
create table public.matches (
  id uuid primary key default gen_random_uuid(),
  sport_id text not null references public.sports (id),
  competition_id uuid not null references public.competitions (id),
  season text,
  round text,
  kickoff_at timestamptz not null,
  home_team_id uuid not null references public.teams (id),
  away_team_id uuid not null references public.teams (id),
  status public.match_status not null default 'scheduled',
  home_score smallint check (home_score is null or home_score >= 0),
  away_score smallint check (away_score is null or away_score >= 0),
  ht_home_score smallint,
  ht_away_score smallint,
  venue text,
  provider_refs jsonb not null default '{}'::jsonb,
  -- { "score": 0-100, "available": [...], "missing": [...] } calculé à la synchronisation
  data_quality jsonb not null default '{}'::jsonb,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint matches_distinct_teams check (home_team_id <> away_team_id)
);
create index matches_kickoff_idx on public.matches (kickoff_at);
create index matches_competition_kickoff_idx on public.matches (competition_id, kickoff_at);
create index matches_home_idx on public.matches (home_team_id);
create index matches_away_idx on public.matches (away_team_id);
create index matches_status_idx on public.matches (status) where status in ('scheduled', 'live');
create trigger matches_updated_at before update on public.matches
  for each row execute function public.set_updated_at();

-- Statistiques détaillées (tirs, corners, cartons, possession…) telles que fournies
create table public.match_stats (
  match_id uuid primary key references public.matches (id) on delete cascade,
  stats jsonb not null,
  source text not null,
  fetched_at timestamptz not null default now()
);

-- ─── Cotes ───────────────────────────────────────────────────────────
create table public.odds_snapshots (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  market text not null references public.markets (code),
  selection text not null,
  line numeric(5, 2),
  bookmaker text not null,
  odds numeric(8, 3) not null check (odds > 1),
  observed_at timestamptz not null,
  source text not null,
  is_opening boolean not null default false,
  is_closing boolean not null default false
);
create index odds_match_market_idx on public.odds_snapshots (match_id, market, observed_at desc);

-- ─── Analyses et estimations des modèles ─────────────────────────────
create table public.analysis_runs (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  requested_by uuid references auth.users (id) on delete set null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'partial', 'failed')),
  engine_version text,
  started_at timestamptz,
  finished_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index analysis_runs_match_idx on public.analysis_runs (match_id);
create index analysis_runs_created_idx on public.analysis_runs (created_at desc);
create index analysis_runs_requested_by_idx on public.analysis_runs (requested_by);

-- Réponse normalisée de chaque agent (schéma JSON strict validé côté serveur, Phase 5)
create table public.model_estimates (
  id uuid primary key default gen_random_uuid(),
  analysis_run_id uuid not null references public.analysis_runs (id) on delete cascade,
  match_id uuid not null references public.matches (id) on delete cascade,
  source text not null check (source in ('openai', 'anthropic', 'deepseek', 'germysoft-stats')),
  model text not null,
  model_version text,
  market text not null references public.markets (code),
  selection text not null,
  probability numeric(6, 5) not null check (probability between 0 and 1),
  justification text,
  favorable_factors jsonb not null default '[]'::jsonb,
  unfavorable_factors jsonb not null default '[]'::jsonb,
  uncertainties jsonb not null default '[]'::jsonb,
  data_used jsonb not null default '[]'::jsonb,
  latency_ms integer,
  cost_usd numeric(10, 6),
  analyzed_at timestamptz not null default now()
);
create index model_estimates_match_idx on public.model_estimates (match_id, market);
create index model_estimates_run_idx on public.model_estimates (analysis_run_id);

-- ─── Prédictions : enregistrées avant le coup d'envoi, jamais modifiées ─
create table public.predictions (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id),
  market text not null references public.markets (code),
  selection text not null,
  probability numeric(6, 5) not null check (probability between 0 and 1),
  odds_observed numeric(8, 3) check (odds_observed is null or odds_observed > 1),
  bookmaker text,
  market_probability numeric(6, 5) check (market_probability is null or market_probability between 0 and 1),
  expected_value numeric(8, 5),
  consensus jsonb not null default '{}'::jsonb,
  models_used text[] not null,
  engine_version text not null,
  inputs_snapshot jsonb not null default '{}'::jsonb,
  data_quality_score smallint check (data_quality_score is null or data_quality_score between 0 and 100),
  analysis_run_id uuid references public.analysis_runs (id),
  created_at timestamptz not null default now(),
  -- Seuls champs modifiables, au règlement :
  status public.prediction_status not null default 'pending',
  settled_at timestamptz,
  closing_odds numeric(8, 3),
  settlement_note text
);
create index predictions_match_idx on public.predictions (match_id);
create index predictions_created_idx on public.predictions (created_at desc);
create index predictions_status_idx on public.predictions (status);
create index predictions_market_idx on public.predictions (market);
create index predictions_run_idx on public.predictions (analysis_run_id);

create or replace function public.guard_prediction()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  _kickoff timestamptz;
begin
  if tg_op = 'DELETE' then
    raise exception 'Les prédictions sont conservées pour la traçabilité : suppression interdite.' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    select kickoff_at into _kickoff from public.matches where id = new.match_id;
    if _kickoff is null or _kickoff <= now() then
      raise exception 'Une prédiction doit être enregistrée avant le coup d''envoi.' using errcode = 'P0001';
    end if;
    new.created_at := now();
    new.status := 'pending';
    new.settled_at := null;
    return new;
  end if;

  -- UPDATE : seuls les champs de règlement peuvent changer, une seule fois
  if (new.match_id, new.market, new.selection, new.probability, new.odds_observed, new.bookmaker,
      new.market_probability, new.expected_value, new.consensus, new.models_used, new.engine_version,
      new.inputs_snapshot, new.data_quality_score, new.analysis_run_id, new.created_at)
     is distinct from
     (old.match_id, old.market, old.selection, old.probability, old.odds_observed, old.bookmaker,
      old.market_probability, old.expected_value, old.consensus, old.models_used, old.engine_version,
      old.inputs_snapshot, old.data_quality_score, old.analysis_run_id, old.created_at) then
    raise exception 'Une prédiction initiale ne peut pas être modifiée rétroactivement.' using errcode = 'P0001';
  end if;
  if old.status <> 'pending' and new.status is distinct from old.status then
    raise exception 'Prédiction déjà réglée.' using errcode = 'P0001';
  end if;
  if new.status <> 'pending' and new.settled_at is null then
    new.settled_at := now();
  end if;
  return new;
end;
$$;

create trigger predictions_guard_insert before insert on public.predictions
  for each row execute function public.guard_prediction();
create trigger predictions_guard_update before update on public.predictions
  for each row execute function public.guard_prediction();
create trigger predictions_guard_delete before delete on public.predictions
  for each row execute function public.guard_prediction();

-- ─── Fournisseurs (IA, données sportives, cotes, moteur) ─────────────
create table public.provider_status (
  id text primary key,
  kind text not null check (kind in ('ai', 'sports_data', 'odds', 'engine')),
  name text not null,
  role text not null,
  enabled boolean not null default false,
  state public.provider_state not null default 'missing_config',
  model text,
  -- Paramètres non secrets : max_tokens, timeout_ms, retries, coût estimé…
  settings jsonb not null default '{}'::jsonb,
  last_checked_at timestamptz,
  last_latency_ms integer,
  last_error text,
  message text,
  updated_at timestamptz not null default now(),
  -- Règle d'honnêteté : « connecté » exige un test réel horodaté
  constraint provider_connected_requires_check check (state <> 'connected' or last_checked_at is not null),
  -- Garde-fou : aucune clé secrète dans cette table (elles vivent dans Supabase Secrets)
  constraint provider_no_secret_in_settings check (
    not (settings ?| array['api_key', 'apiKey', 'secret', 'token', 'password'])
  )
);
create trigger provider_status_updated_at before update on public.provider_status
  for each row execute function public.set_updated_at();

create table public.sync_runs (
  id bigint generated always as identity primary key,
  provider_id text not null references public.provider_status (id),
  job text not null,
  status text not null check (status in ('running', 'success', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  items_processed integer not null default 0,
  error text
);
create index sync_runs_provider_idx on public.sync_runs (provider_id, started_at desc);

-- ─── Favoris ─────────────────────────────────────────────────────────
create table public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entity_type text not null check (entity_type in ('team', 'competition', 'match', 'combination')),
  entity_id text not null,
  label text check (label is null or char_length(label) <= 160),
  created_at timestamptz not null default now(),
  unique (user_id, entity_type, entity_id)
);

-- Plafond de favoris selon l'offre, vérifié côté serveur
create or replace function public.guard_favorites_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _max integer;
  _count integer;
begin
  if public._has_role(new.user_id, 'admin') then
    return new;
  end if;
  select (quotas ->> 'favorites_max')::integer into _max from public.plans where id = public._plan_of(new.user_id);
  select count(*) into _count from public.favorites where user_id = new.user_id;
  if _max is not null and _count >= _max then
    raise exception 'Limite de % favoris atteinte pour votre offre.', _max using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_favorites_limit() from public, anon, authenticated;

create trigger favorites_limit before insert on public.favorites
  for each row execute function public.guard_favorites_limit();

-- ─── Notifications ───────────────────────────────────────────────────
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind public.notification_kind not null,
  title text not null,
  body text not null default '',
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

-- ═══ Row Level Security ══════════════════════════════════════════════
alter table public.sports enable row level security;
alter table public.markets enable row level security;
alter table public.competitions enable row level security;
alter table public.teams enable row level security;
alter table public.matches enable row level security;
alter table public.match_stats enable row level security;
alter table public.odds_snapshots enable row level security;
alter table public.analysis_runs enable row level security;
alter table public.model_estimates enable row level security;
alter table public.predictions enable row level security;
alter table public.provider_status enable row level security;
alter table public.sync_runs enable row level security;
alter table public.favorites enable row level security;
alter table public.notifications enable row level security;

-- Référentiel : visible des visiteurs ; activation/désactivation par un admin
create policy "sports_select_all" on public.sports for select to anon, authenticated using (true);
create policy "sports_update_admin" on public.sports for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "markets_select_all" on public.markets for select to anon, authenticated using (true);
create policy "markets_update_admin" on public.markets for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "competitions_select_all" on public.competitions for select to anon, authenticated using (true);
create policy "competitions_update_admin" on public.competitions for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "teams_select_all" on public.teams for select to anon, authenticated using (true);
create policy "matches_select_all" on public.matches for select to anon, authenticated using (true);

-- Données détaillées : comptes connectés
create policy "match_stats_select_auth" on public.match_stats for select to authenticated using (true);
create policy "odds_select_auth" on public.odds_snapshots for select to authenticated using (true);
create policy "analysis_runs_select_auth" on public.analysis_runs for select to authenticated using (true);
create policy "predictions_select_auth" on public.predictions for select to authenticated using (true);
-- Détail des agents IA : offres Starter et supérieures
create policy "model_estimates_select_starter" on public.model_estimates for select to authenticated
  using (public.plan_at_least('starter'));

-- Fournisseurs : statut lisible par les connectés, configuration par un admin
create policy "provider_status_select_auth" on public.provider_status for select to authenticated using (true);
create policy "provider_status_update_admin" on public.provider_status for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "sync_runs_select_admin" on public.sync_runs for select to authenticated using (public.is_admin());

-- Données personnelles
create policy "favorites_select_own" on public.favorites for select to authenticated using (user_id = (select auth.uid()));
create policy "favorites_insert_own" on public.favorites for insert to authenticated with check (user_id = (select auth.uid()));
create policy "favorites_delete_own" on public.favorites for delete to authenticated using (user_id = (select auth.uid()));
create policy "notifications_select_own" on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy "notifications_update_own" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notifications_delete_own" on public.notifications for delete to authenticated using (user_id = (select auth.uid()));

-- ═══ Droits ══════════════════════════════════════════════════════════
revoke all on public.sports, public.markets, public.competitions, public.teams, public.matches,
  public.match_stats, public.odds_snapshots, public.analysis_runs, public.model_estimates,
  public.predictions, public.provider_status, public.sync_runs, public.favorites, public.notifications
  from anon, authenticated;

grant select on public.sports, public.markets, public.competitions, public.teams, public.matches to anon, authenticated;
grant update (active) on public.sports, public.markets to authenticated;
grant update (active, priority) on public.competitions to authenticated;
grant select on public.match_stats, public.odds_snapshots, public.analysis_runs, public.model_estimates,
  public.predictions, public.provider_status, public.sync_runs to authenticated;
grant update (enabled, model, settings) on public.provider_status to authenticated;
grant select, insert, delete on public.favorites to authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
