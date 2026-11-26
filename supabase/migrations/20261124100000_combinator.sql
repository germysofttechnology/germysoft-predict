-- ═══════════════════════════════════════════════════════════════════
-- Phase 7 : générateur de combinaisons et simulateur Monte-Carlo
--
--  - combinator_inputs : matrices publiées du moteur et dernières cotes des
--    rencontres à venir (service_role uniquement, lu par la fonction Edge).
--  - combinator_reserve : consomme le quota journalier (combinaisons ou
--    simulations) et vérifie le nombre de tirages autorisé par l'offre.
--  - saved_combinations : combinaisons enregistrées par l'utilisateur,
--    privées, liées à un favori (la limite de favoris de l'offre s'applique).
-- ═══════════════════════════════════════════════════════════════════

-- ─── Entrées du calcul ──────────────────────────────────────────────
create or replace function public.combinator_inputs(_match_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if _match_ids is null or cardinality(_match_ids) = 0 then
    return '[]'::jsonb;
  end if;
  if cardinality(_match_ids) > 30 then
    raise exception '30 rencontres au maximum.' using errcode = '22023';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'matchId', m.id,
             'kickoff', m.kickoff_at,
             'status', m.status,
             'home', h.name,
             'away', a.name,
             'competition', c.name,
             'dataQuality', case when jsonb_typeof(m.data_quality -> 'score') = 'number' then (m.data_quality ->> 'score')::numeric end,
             'engine', case when e.id is null then null else jsonb_build_object(
               'status', e.status,
               'engineVersion', e.engine_version,
               'uncertainty', e.uncertainty_level,
               'expectedGoals', e.payload -> 'expectedGoals',
               'scoreMatrix', e.payload -> 'scoreMatrix') end,
             'oddsRows', coalesce(o.rows, '[]'::jsonb)
           ) order by m.kickoff_at, m.id), '[]'::jsonb)
      from public.matches m
      join public.teams h on h.id = m.home_team_id
      join public.teams a on a.id = m.away_team_id
      join public.competitions c on c.id = m.competition_id
      left join lateral (
        select x.id, x.status, x.engine_version, x.uncertainty_level, x.payload
          from public.engine_outputs x
         where x.match_id = m.id
         order by x.created_at desc
         limit 1
      ) e on true
      left join lateral (
        -- Dernière cote de chaque bookmaker pour les marchés décidés par le score final
        select jsonb_agg(jsonb_build_object(
                 'market', q.market, 'selection', q.selection, 'bookmaker', q.bookmaker,
                 'odds', q.odds, 'observed_at', q.observed_at)) as rows
          from (
            select distinct on (s.bookmaker, s.market, s.selection) s.market, s.selection, s.bookmaker, s.odds, s.observed_at
              from public.odds_snapshots s
             where s.match_id = m.id
               and (s.market in ('FT_1X2', 'DC', 'BTTS', 'CS', 'TEAM_GOALS_HOME', 'TEAM_GOALS_AWAY') or s.market ~ '^OU_[0-4]\.5$')
             order by s.bookmaker, s.market, s.selection, s.observed_at desc
          ) q
      ) o on true
     where m.id = any (_match_ids)
       and m.status = 'scheduled'
       and m.kickoff_at > now()
  );
end;
$$;

-- ─── Quotas ─────────────────────────────────────────────────────────
create or replace function public.combinator_reserve(_user uuid, _job text, _iterations integer default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _max integer;
  _quota jsonb;
begin
  if _user is null then
    raise exception 'Utilisateur requis.' using errcode = '22023';
  end if;
  if _job = 'generate' then
    return private.consume_quota_for(_user, 'combinations_per_day', 1);
  elsif _job = 'simulate' then
    select (p.quotas ->> 'simulation_max_iterations')::integer into _max
      from public.plans p where p.id = private._plan_of(_user);
    if private._has_role(_user, 'admin') then
      _max := 100000;
    end if;
    _max := least(coalesce(_max, 10000), 100000);
    if _iterations is null or _iterations < 1000 or _iterations > _max then
      return jsonb_build_object('allowed', false, 'reason', 'iterations_exceeded', 'max_iterations', _max);
    end if;
    _quota := private.consume_quota_for(_user, 'simulations_per_day', 1);
    return _quota || jsonb_build_object('max_iterations', _max);
  end if;
  raise exception 'Tâche inconnue : %', _job using errcode = '22023';
end;
$$;

revoke execute on function public.combinator_inputs(uuid[]) from public, anon, authenticated;
revoke execute on function public.combinator_reserve(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.combinator_inputs(uuid[]) to service_role;
grant execute on function public.combinator_reserve(uuid, text, integer) to service_role;

-- ─── Combinaisons enregistrées ──────────────────────────────────────
create table public.saved_combinations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- [{ matchId, market, selection }]
  legs jsonb not null check (jsonb_typeof(legs) = 'array' and jsonb_array_length(legs) between 1 and 12),
  -- Évaluation au moment de l'enregistrement (probabilités, cotes, libellés)
  snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(snapshot) = 'object' and pg_column_size(snapshot) <= 16384),
  created_at timestamptz not null default now()
);
create index saved_combinations_user_idx on public.saved_combinations (user_id, created_at desc);

alter table public.saved_combinations enable row level security;
create policy "saved_combinations_select_own" on public.saved_combinations for select to authenticated using (user_id = (select auth.uid()));
create policy "saved_combinations_delete_own" on public.saved_combinations for delete to authenticated using (user_id = (select auth.uid()));
-- Pas d'insertion directe : uniquement par save_combination (contrôles et favori)
revoke all on public.saved_combinations from anon, authenticated;
grant select, delete on public.saved_combinations to authenticated;

create or replace function private.valid_combination_legs(_legs jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(_legs) = 'array'
     and jsonb_array_length(_legs) between 1 and 12
     and not exists (
       select 1 from jsonb_array_elements(_legs) l
        where jsonb_typeof(l) <> 'object'
           or coalesce(l ->> 'matchId', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
           or not (
                (l ->> 'market' = 'FT_1X2' and l ->> 'selection' in ('home', 'draw', 'away'))
             or (l ->> 'market' = 'DC' and l ->> 'selection' in ('1X', 'X2', '12'))
             or (l ->> 'market' = 'BTTS' and l ->> 'selection' in ('yes', 'no'))
             or (coalesce(l ->> 'market', '') ~ '^OU_[0-4]\.5$' and l ->> 'selection' in ('over', 'under'))
             or (l ->> 'market' in ('TEAM_GOALS_HOME', 'TEAM_GOALS_AWAY') and coalesce(l ->> 'selection', '') ~ '^(over|under)_[0-2]\.5$')
             or (l ->> 'market' = 'CS' and coalesce(l ->> 'selection', '') ~ '^[0-9]{1,2}-[0-9]{1,2}$')
           )
     )
     and (select count(distinct (l ->> 'matchId') || '|' || (l ->> 'market') || '|' || (l ->> 'selection')) from jsonb_array_elements(_legs) l) = jsonb_array_length(_legs);
$$;
revoke all on function private.valid_combination_legs(jsonb) from public, anon, authenticated;

create or replace function public.save_combination(_name text, _legs jsonb, _snapshot jsonb default '{}'::jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _uid uuid := (select auth.uid());
  _id uuid;
  _clean text := btrim(coalesce(_name, ''));
begin
  if _uid is null then
    raise exception 'Authentification requise.' using errcode = '28000';
  end if;
  if char_length(_clean) not between 1 and 80 then
    raise exception 'Le nom doit contenir de 1 à 80 caractères.' using errcode = '22023';
  end if;
  if not private.valid_combination_legs(_legs) then
    raise exception 'Sélections invalides.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(_legs) l
     where not exists (select 1 from public.matches m where m.id = (l ->> 'matchId')::uuid)
  ) then
    raise exception 'Rencontre inconnue.' using errcode = '22023';
  end if;
  if _snapshot is null or jsonb_typeof(_snapshot) <> 'object' or pg_column_size(_snapshot) > 16384 then
    raise exception 'Instantané invalide.' using errcode = '22023';
  end if;

  insert into public.saved_combinations (user_id, name, legs, snapshot)
  values (_uid, _clean, _legs, _snapshot)
  returning id into _id;

  -- Le favori applique la limite de l'offre (guard_favorites_limit) : en cas de dépassement, tout est annulé
  insert into public.favorites (user_id, entity_type, entity_id, label)
  values (_uid, 'combination', _id::text, left(_clean, 160));

  return _id;
end;
$$;
revoke execute on function public.save_combination(text, jsonb, jsonb) from public, anon;
grant execute on function public.save_combination(text, jsonb, jsonb) to authenticated;

-- Suppression liée dans les deux sens (favori ⇄ combinaison enregistrée)
create or replace function private.on_saved_combination_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.favorites
   where user_id = old.user_id and entity_type = 'combination' and entity_id = old.id::text;
  return old;
end;
$$;

create or replace function private.on_combination_favorite_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.entity_type = 'combination' then
    delete from public.saved_combinations
     where user_id = old.user_id and id::text = old.entity_id;
  end if;
  return old;
end;
$$;
revoke all on function private.on_saved_combination_deleted() from public, anon, authenticated;
revoke all on function private.on_combination_favorite_deleted() from public, anon, authenticated;

create trigger saved_combinations_unlink after delete on public.saved_combinations
  for each row execute function private.on_saved_combination_deleted();
create trigger favorites_unlink_combination after delete on public.favorites
  for each row when (old.entity_type = 'combination') execute function private.on_combination_favorite_deleted();
