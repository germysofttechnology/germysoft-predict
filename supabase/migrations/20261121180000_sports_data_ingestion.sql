-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 3.1 : ingestion des données sportives.
--  • Correspondances identifiants fournisseurs ↔ entités internes
--  • Classements, contexte de match (blessures, compositions)
--  • Un seul fournisseur de données sportives actif à la fois
--  • Fonctions d'import atomiques (service_role uniquement)
--  • Qualité des données calculée à partir de ce qui est réellement en base
-- ════════════════════════════════════════════════════════════════════

-- ─── Correspondances fournisseur ↔ entité ────────────────────────────
create table public.external_refs (
  provider text not null references public.provider_status (id),
  entity_type text not null check (entity_type in ('team', 'match')),
  external_id text not null,
  entity_id uuid not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (provider, entity_type, external_id)
);
create index external_refs_entity_idx on public.external_refs (entity_type, entity_id);

-- ─── Classements ─────────────────────────────────────────────────────
create table public.standings (
  competition_id uuid not null references public.competitions (id) on delete cascade,
  season text not null,
  team_id uuid not null references public.teams (id) on delete cascade,
  group_name text not null default '',
  position smallint,
  played smallint,
  won smallint,
  drawn smallint,
  lost smallint,
  goals_for smallint,
  goals_against smallint,
  points smallint,
  form text,
  source text not null,
  updated_at timestamptz not null default now(),
  primary key (competition_id, season, group_name, team_id)
);
create index standings_team_idx on public.standings (team_id);

-- ─── Contexte de match : absences et compositions (si le fournisseur les donne) ─
create table public.match_context (
  match_id uuid primary key references public.matches (id) on delete cascade,
  injuries jsonb,
  lineups jsonb,
  source text not null,
  fetched_at timestamptz not null default now()
);

-- ─── Un seul fournisseur de données sportives actif ──────────────────
create unique index provider_one_enabled_sports_data
  on public.provider_status (kind) where kind = 'sports_data' and enabled;

-- ═══ Qualité des données (calculée, jamais saisie) ═══════════════════
create or replace function public.refresh_data_quality(_match_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  avail text[];
  miss text[];
  n integer := 0;
  w constant jsonb := '{"classement":15,"forme":15,"cotes":15,"confrontations":10,"domicile_exterieur":12,"statistiques_avancees":11,"blessures":12,"compositions":10}';
begin
  for r in select m.* from public.matches m where m.id = any(_match_ids) loop
    avail := array[]::text[];

    if (select count(distinct s.team_id) from public.standings s
         where s.competition_id = r.competition_id
           and s.team_id in (r.home_team_id, r.away_team_id)
           and (r.season is null or s.season = r.season)) = 2 then
      avail := avail || 'classement'::text;
    end if;

    if (select count(*) from public.matches p where p.status = 'finished' and p.kickoff_at < r.kickoff_at
          and r.home_team_id in (p.home_team_id, p.away_team_id)) >= 5
       and (select count(*) from public.matches p where p.status = 'finished' and p.kickoff_at < r.kickoff_at
          and r.away_team_id in (p.home_team_id, p.away_team_id)) >= 5 then
      avail := avail || 'forme'::text;
    end if;

    if exists (select 1 from public.matches p where p.status = 'finished' and p.kickoff_at < r.kickoff_at
                 and ((p.home_team_id = r.home_team_id and p.away_team_id = r.away_team_id)
                   or (p.home_team_id = r.away_team_id and p.away_team_id = r.home_team_id))) then
      avail := avail || 'confrontations'::text;
    end if;

    if (select count(*) from public.matches p where p.status = 'finished' and p.kickoff_at < r.kickoff_at
          and p.home_team_id = r.home_team_id) >= 3
       and (select count(*) from public.matches p where p.status = 'finished' and p.kickoff_at < r.kickoff_at
          and p.away_team_id = r.away_team_id) >= 3 then
      avail := avail || 'domicile_exterieur'::text;
    end if;

    if exists (select 1 from public.odds_snapshots o where o.match_id = r.id and o.market = 'FT_1X2') then
      avail := avail || 'cotes'::text;
    end if;

    if (select count(*) from public.match_stats ms join public.matches p on p.id = ms.match_id
          where p.kickoff_at < r.kickoff_at and r.home_team_id in (p.home_team_id, p.away_team_id)) >= 3
       and (select count(*) from public.match_stats ms join public.matches p on p.id = ms.match_id
          where p.kickoff_at < r.kickoff_at and r.away_team_id in (p.home_team_id, p.away_team_id)) >= 3 then
      avail := avail || 'statistiques_avancees'::text;
    end if;

    if exists (select 1 from public.match_context c where c.match_id = r.id and c.injuries is not null) then
      avail := avail || 'blessures'::text;
    end if;
    if exists (select 1 from public.match_context c where c.match_id = r.id and c.lineups is not null) then
      avail := avail || 'compositions'::text;
    end if;

    select coalesce(array_agg(k order by k), array[]::text[]) into miss
      from jsonb_object_keys(w) k where not (k = any(avail));

    update public.matches set data_quality = jsonb_build_object(
      'score', (select coalesce(sum((w ->> k)::integer), 0) from unnest(avail) k),
      'available', to_jsonb(avail),
      'missing', to_jsonb(miss),
      'computed_at', now()
    ) where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ═══ Imports (appelés par les Edge Functions avec la clé service_role) ═

-- Équipe : retrouvée par sa correspondance fournisseur, sinon créée.
create or replace function public._ingest_team(_provider text, _sport text, _team jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  _id uuid;
  _ext text := _team ->> 'external_id';
begin
  if _ext is null or coalesce(trim(_team ->> 'name'), '') = '' then
    raise exception 'Équipe invalide : identifiant ou nom manquant (%).', _team using errcode = '22023';
  end if;
  select entity_id into _id from public.external_refs
   where provider = _provider and entity_type = 'team' and external_id = _ext;
  if _id is null then
    insert into public.teams (sport_id, name, short_name, country, logo_url, provider_refs)
    values (_sport, _team ->> 'name', nullif(_team ->> 'short_name', ''), nullif(_team ->> 'country', ''),
            nullif(_team ->> 'logo_url', ''), jsonb_build_object(_provider, _ext))
    returning id into _id;
    insert into public.external_refs (provider, entity_type, external_id, entity_id) values (_provider, 'team', _ext, _id);
  else
    update public.teams set
      name = _team ->> 'name',
      short_name = coalesce(nullif(_team ->> 'short_name', ''), short_name),
      country = coalesce(nullif(_team ->> 'country', ''), country),
      logo_url = coalesce(nullif(_team ->> 'logo_url', ''), logo_url)
    where id = _id;
  end if;
  return _id;
end;
$$;

-- Matchs normalisés : [{external_id, competition_code, season, round, kickoff_at, status,
--   home:{external_id,name,short_name,country,logo_url}, away:{…}, home_score, away_score,
--   ht_home_score, ht_away_score, venue}]
create or replace function public.ingest_fixtures(_provider text, _fixtures jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f jsonb;
  _comp record;
  _home uuid;
  _away uuid;
  _match uuid;
  _ext text;
  _inserted integer := 0;
  _updated integer := 0;
  _skipped jsonb := '[]'::jsonb;
  _ids uuid[] := array[]::uuid[];
begin
  if not exists (select 1 from public.provider_status where id = _provider and kind = 'sports_data') then
    raise exception 'Fournisseur de données sportives inconnu : %', _provider using errcode = '22023';
  end if;

  for f in select * from jsonb_array_elements(coalesce(_fixtures, '[]'::jsonb)) loop
    _ext := f ->> 'external_id';
    select id, sport_id into _comp from public.competitions where code = f ->> 'competition_code';
    if _comp.id is null or _ext is null or f ->> 'kickoff_at' is null then
      _skipped := _skipped || jsonb_build_object('external_id', _ext, 'reason', 'compétition inconnue ou données incomplètes');
      continue;
    end if;
    if (f -> 'home' ->> 'external_id') = (f -> 'away' ->> 'external_id') then
      _skipped := _skipped || jsonb_build_object('external_id', _ext, 'reason', 'équipes identiques');
      continue;
    end if;

    _home := public._ingest_team(_provider, _comp.sport_id, f -> 'home');
    _away := public._ingest_team(_provider, _comp.sport_id, f -> 'away');

    select entity_id into _match from public.external_refs
     where provider = _provider and entity_type = 'match' and external_id = _ext;

    if _match is null then
      insert into public.matches (sport_id, competition_id, season, round, kickoff_at, home_team_id, away_team_id, status,
                                  home_score, away_score, ht_home_score, ht_away_score, venue, provider_refs, last_synced_at)
      values (_comp.sport_id, _comp.id, f ->> 'season', f ->> 'round', (f ->> 'kickoff_at')::timestamptz, _home, _away,
              coalesce(f ->> 'status', 'scheduled')::public.match_status,
              (f ->> 'home_score')::smallint, (f ->> 'away_score')::smallint,
              (f ->> 'ht_home_score')::smallint, (f ->> 'ht_away_score')::smallint,
              f ->> 'venue', jsonb_build_object(_provider, _ext), now())
      returning id into _match;
      insert into public.external_refs (provider, entity_type, external_id, entity_id) values (_provider, 'match', _ext, _match);
      _inserted := _inserted + 1;
    else
      update public.matches set
        season = coalesce(f ->> 'season', season),
        round = coalesce(f ->> 'round', round),
        kickoff_at = (f ->> 'kickoff_at')::timestamptz,
        home_team_id = _home,
        away_team_id = _away,
        status = coalesce(f ->> 'status', status::text)::public.match_status,
        home_score = (f ->> 'home_score')::smallint,
        away_score = (f ->> 'away_score')::smallint,
        ht_home_score = (f ->> 'ht_home_score')::smallint,
        ht_away_score = (f ->> 'ht_away_score')::smallint,
        venue = coalesce(f ->> 'venue', venue),
        last_synced_at = now()
      where id = _match;
      _updated := _updated + 1;
    end if;
    _ids := _ids || _match;
  end loop;

  perform public.refresh_data_quality(_ids);
  return jsonb_build_object('inserted', _inserted, 'updated', _updated, 'skipped', _skipped, 'match_ids', to_jsonb(_ids));
end;
$$;

-- Classement : [{team:{…}, position, played, won, drawn, lost, goals_for, goals_against, points, form, group_name}]
create or replace function public.ingest_standings(_provider text, _competition_code text, _season text, _rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  _comp record;
  _team uuid;
  n integer := 0;
begin
  select id, sport_id into _comp from public.competitions where code = _competition_code;
  if _comp.id is null then
    raise exception 'Compétition inconnue : %', _competition_code using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(coalesce(_rows, '[]'::jsonb)) loop
    _team := public._ingest_team(_provider, _comp.sport_id, r -> 'team');
    insert into public.standings (competition_id, season, team_id, group_name, position, played, won, drawn, lost,
                                  goals_for, goals_against, points, form, source, updated_at)
    values (_comp.id, _season, _team, coalesce(r ->> 'group_name', ''), (r ->> 'position')::smallint, (r ->> 'played')::smallint,
            (r ->> 'won')::smallint, (r ->> 'drawn')::smallint, (r ->> 'lost')::smallint, (r ->> 'goals_for')::smallint,
            (r ->> 'goals_against')::smallint, (r ->> 'points')::smallint, r ->> 'form', _provider, now())
    on conflict (competition_id, season, group_name, team_id) do update set
      position = excluded.position, played = excluded.played, won = excluded.won, drawn = excluded.drawn,
      lost = excluded.lost, goals_for = excluded.goals_for, goals_against = excluded.goals_against,
      points = excluded.points, form = excluded.form, source = excluded.source, updated_at = now();
    n := n + 1;
  end loop;
  perform public.refresh_data_quality(array(
    select id from public.matches where competition_id = _comp.id and status in ('scheduled', 'live')));
  return n;
end;
$$;

-- Cotes : [{match_id, market, selection, line, bookmaker, odds, observed_at}]
-- La première cote vue pour (match, marché, sélection, ligne, bookmaker) est marquée « ouverture ».
create or replace function public.ingest_odds(_source text, _rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  n integer := 0;
  _ids uuid[] := array[]::uuid[];
  _match uuid;
begin
  for r in select * from jsonb_array_elements(coalesce(_rows, '[]'::jsonb)) loop
    _match := (r ->> 'match_id')::uuid;
    if not exists (select 1 from public.markets where code = r ->> 'market') then
      continue;
    end if;
    insert into public.odds_snapshots (match_id, market, selection, line, bookmaker, odds, observed_at, source, is_opening)
    values (_match, r ->> 'market', r ->> 'selection', (r ->> 'line')::numeric, r ->> 'bookmaker', (r ->> 'odds')::numeric,
            (r ->> 'observed_at')::timestamptz, _source,
            not exists (select 1 from public.odds_snapshots o
                         where o.match_id = _match and o.market = r ->> 'market' and o.selection = r ->> 'selection'
                           and o.bookmaker = r ->> 'bookmaker' and o.line is not distinct from (r ->> 'line')::numeric));
    if not (_match = any(_ids)) then _ids := _ids || _match; end if;
    n := n + 1;
  end loop;
  perform public.refresh_data_quality(_ids);
  return n;
end;
$$;

-- ─── Administration : fournisseur actif et correspondances de compétitions ─
create or replace function public.admin_set_active_sports_provider(_provider text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if _provider is not null and not exists (select 1 from public.provider_status where id = _provider and kind = 'sports_data') then
    raise exception 'Fournisseur de données sportives inconnu : %', _provider using errcode = '22023';
  end if;
  update public.provider_status set enabled = false where kind = 'sports_data' and enabled and id is distinct from _provider;
  if _provider is not null then
    update public.provider_status set enabled = true where id = _provider;
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'provider.sports_data.activate', 'provider', coalesce(_provider, 'aucun'), '{}'::jsonb);
end;
$$;

create or replace function public.admin_set_provider_enabled(_provider text, _enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if (select kind from public.provider_status where id = _provider) = 'sports_data' then
    raise exception 'Utilisez admin_set_active_sports_provider pour les données sportives.' using errcode = '22023';
  end if;
  update public.provider_status set enabled = _enabled where id = _provider;
  if not found then
    raise exception 'Fournisseur inconnu : %', _provider using errcode = '22023';
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), case when _enabled then 'provider.enable' else 'provider.disable' end, 'provider', _provider, '{}'::jsonb);
end;
$$;

create or replace function public.admin_set_competition_ref(_competition_id uuid, _provider text, _external_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.provider_status where id = _provider and kind in ('sports_data', 'odds')) then
    raise exception 'Fournisseur inconnu : %', _provider using errcode = '22023';
  end if;
  update public.competitions
     set provider_refs = case when nullif(trim(_external_id), '') is null then provider_refs - _provider
                              else provider_refs || jsonb_build_object(_provider, trim(_external_id)) end
   where id = _competition_id;
  if not found then
    raise exception 'Compétition inconnue.' using errcode = '22023';
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'competition.provider_ref', 'competition', _competition_id::text,
          jsonb_build_object('provider', _provider, 'external_id', nullif(trim(_external_id), '')));
end;
$$;

-- ═══ RLS et droits ═══════════════════════════════════════════════════
alter table public.external_refs enable row level security;
alter table public.standings enable row level security;
alter table public.match_context enable row level security;

create policy "external_refs_select_admin" on public.external_refs for select to authenticated using (private.is_admin());
create policy "standings_select_all" on public.standings for select to anon, authenticated using (true);
create policy "match_context_select_auth" on public.match_context for select to authenticated using (true);

revoke all on public.external_refs, public.standings, public.match_context from anon, authenticated;
grant select on public.external_refs to authenticated;
grant select on public.standings to anon, authenticated;
grant select on public.match_context to authenticated;

-- Imports : service_role uniquement
revoke execute on function public.refresh_data_quality(uuid[]) from public, anon, authenticated;
revoke execute on function public._ingest_team(text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.ingest_fixtures(text, jsonb) from public, anon, authenticated;
revoke execute on function public.ingest_standings(text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.ingest_odds(text, jsonb) from public, anon, authenticated;
grant execute on function public.refresh_data_quality(uuid[]) to service_role;
grant execute on function public._ingest_team(text, text, jsonb) to service_role;
grant execute on function public.ingest_fixtures(text, jsonb) to service_role;
grant execute on function public.ingest_standings(text, text, text, jsonb) to service_role;
grant execute on function public.ingest_odds(text, jsonb) to service_role;

-- Administration : comptes connectés (le rôle admin est vérifié dans la fonction)
revoke execute on function public.admin_set_active_sports_provider(text) from public, anon;
revoke execute on function public.admin_set_provider_enabled(text, boolean) from public, anon;
revoke execute on function public.admin_set_competition_ref(uuid, text, text) from public, anon;
grant execute on function public.admin_set_active_sports_provider(text) to authenticated;
grant execute on function public.admin_set_provider_enabled(text, boolean) to authenticated;
grant execute on function public.admin_set_competition_ref(uuid, text, text) to authenticated;
