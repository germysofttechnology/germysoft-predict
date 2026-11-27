-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 9 : historique, règlement et performance.
--  • Score du temps réglementaire : les marchés « fin de match » se règlent
--    sur 90 minutes + arrêts de jeu. Si la source ne le fournit pas pour un
--    match décidé en prolongation (ou une coupe sans précision), la prédiction
--    reste « non réglée » : aucun score n'est deviné.
--  • Règlement automatique des prédictions (moteur et consensus) et des value
--    bets dès qu'un match est terminé, annulé ou interrompu ; cote de clôture
--    (dernière cote de chaque bookmaker avant le coup d'envoi) et probabilité
--    du marché sans marge à la clôture enregistrées au même moment.
--  • Une prédiction réglée ne change plus jamais (déclencheur).
--  • Performance Lab : statistiques suffisantes (sommes, effectifs) calculées
--    en base, sous RLS ; moyennes, intervalles de confiance et verdicts sont
--    calculés par src/lib/stats/performance.ts (une seule implémentation).
--    La même agrégation existe en TypeScript pour la démonstration ; les deux
--    sont vérifiées sur supabase/tests/performance_vectors.json.
-- ════════════════════════════════════════════════════════════════════

-- ─── Score du temps réglementaire ────────────────────────────────────
alter table public.matches
  add column decided_in text check (decided_in is null or decided_in in ('regular', 'extra_time', 'penalties')),
  add column regular_home_score smallint check (regular_home_score is null or regular_home_score >= 0),
  add column regular_away_score smallint check (regular_away_score is null or regular_away_score >= 0);

comment on column public.matches.decided_in is 'Fin du match selon la source : temps réglementaire, prolongation ou tirs au but.';
comment on column public.matches.regular_home_score is 'Score à la fin du temps réglementaire (90 minutes + arrêts de jeu), si la source le fournit.';

-- Fixtures : mêmes règles qu'en phase 3, plus decided_in et le score du temps réglementaire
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
  _decided text;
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
    _decided := case when f ->> 'decided_in' in ('regular', 'extra_time', 'penalties') then f ->> 'decided_in' end;

    _home := public._ingest_team(_provider, _comp.sport_id, f -> 'home');
    _away := public._ingest_team(_provider, _comp.sport_id, f -> 'away');

    select entity_id into _match from public.external_refs
     where provider = _provider and entity_type = 'match' and external_id = _ext;

    if _match is null then
      insert into public.matches (sport_id, competition_id, season, round, kickoff_at, home_team_id, away_team_id, status,
                                  home_score, away_score, ht_home_score, ht_away_score, decided_in, regular_home_score, regular_away_score,
                                  venue, provider_refs, last_synced_at)
      values (_comp.sport_id, _comp.id, f ->> 'season', f ->> 'round', (f ->> 'kickoff_at')::timestamptz, _home, _away,
              coalesce(f ->> 'status', 'scheduled')::public.match_status,
              (f ->> 'home_score')::smallint, (f ->> 'away_score')::smallint,
              (f ->> 'ht_home_score')::smallint, (f ->> 'ht_away_score')::smallint,
              _decided, (f ->> 'regular_home_score')::smallint, (f ->> 'regular_away_score')::smallint,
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
        decided_in = coalesce(_decided, decided_in),
        regular_home_score = coalesce((f ->> 'regular_home_score')::smallint, regular_home_score),
        regular_away_score = coalesce((f ->> 'regular_away_score')::smallint, regular_away_score),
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

/**
 * Score retenu pour régler les marchés « fin de match » (identique à
 * src/lib/stats/settlement.ts) : le score du temps réglementaire fourni par la
 * source ; sinon le score final si le match s'est terminé dans le temps
 * réglementaire (ou en championnat, où il n'y a pas de prolongation) ; sinon
 * rien — et le motif.
 */
create or replace function private.regular_score(_status text, _home integer, _away integer, _decided text,
                                                 _regular_home integer, _regular_away integer, _competition_kind text)
returns table (home integer, away integer, reason text)
language sql
immutable
set search_path = ''
as $$
  select
    case when ok then coalesce(_regular_home, _home) end,
    case when ok then coalesce(_regular_away, _away) end,
    case when ok then null
         when _status <> 'finished' then 'Rencontre non terminée.'
         when _home is null or _away is null then 'Score final non transmis par la source.'
         when _decided in ('extra_time', 'penalties') then 'Score du temps réglementaire non transmis par la source (match décidé après prolongation).'
         else 'Fin du match dans le temps réglementaire non confirmée par la source pour cette compétition à élimination directe possible.'
    end
  from (select _status = 'finished' and (
                 (_regular_home is not null and _regular_away is not null)
                 or (_home is not null and _away is not null
                     and (_decided = 'regular' or (_decided is null and _competition_kind = 'league')))
               ) as ok) x;
$$;

/** Sélection gagnante ? (null : marché remboursé ou non réglable). Identique à settlement.ts. */
create or replace function private.selection_won(_market text, _selection text, _home integer, _away integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when _home is null or _away is null then null
    when _market = 'FT_1X2' then case _selection when 'home' then _home > _away when 'draw' then _home = _away when 'away' then _home < _away end
    when _market = 'DNB' then case when _home = _away then null else case _selection when 'home' then _home > _away when 'away' then _home < _away end end
    when _market = 'DC' then case _selection when '1X' then _home >= _away when 'X2' then _home <= _away when '12' then _home <> _away end
    when _market = 'BTTS' then case _selection when 'yes' then _home > 0 and _away > 0 when 'no' then not (_home > 0 and _away > 0) end
    when _market ~ '^OU_[0-9]+\.5$' then case _selection
      when 'over' then (_home + _away) > substr(_market, 4)::numeric
      when 'under' then (_home + _away) < substr(_market, 4)::numeric end
  end;
$$;

/** Issues d'un marché qui forment une partition (évaluation probabiliste) ; null sinon. */
create or replace function private.market_selections(_market text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    when _market = 'FT_1X2' then array['home', 'draw', 'away']
    when _market = 'DNB' then array['home', 'away']
    when _market = 'BTTS' then array['yes', 'no']
    when _market ~ '^OU_[0-9]+\.5$' then array['over', 'under']
  end;
$$;

/**
 * Ligne de clôture : dernière cote de chaque bookmaker observée avant le coup
 * d'envoi ; meilleure cote par issue ; probabilité sans marge moyennée sur les
 * bookmakers qui cotent toutes les issues du marché (même méthode que les value bets).
 */
create or replace function private.closing_line(_match uuid, _kickoff timestamptz)
returns table (market text, selection text, odds double precision, market_probability double precision)
language sql
stable
set search_path = ''
as $$
  with latest as (
    select distinct on (o.market, o.selection, o.bookmaker) o.market, o.selection, o.bookmaker, o.odds::double precision as odds
      from public.odds_snapshots o
     where o.match_id = _match and o.observed_at < _kickoff
     order by o.market, o.selection, o.bookmaker, o.observed_at desc, o.id desc
  ),
  complete as (
    select l.market, l.bookmaker
      from latest l
     where l.selection = any (private.market_selections(l.market))
     group by l.market, l.bookmaker
    having count(*) = cardinality(private.market_selections(l.market))
  ),
  book_fair as (
    select l.market, l.selection, (1 / l.odds) / sum(1 / l.odds) over (partition by l.market, l.bookmaker) as p
      from latest l join complete c on c.market = l.market and c.bookmaker = l.bookmaker
     where l.selection = any (private.market_selections(l.market))
  ),
  fair as (select b.market, b.selection, avg(b.p) as p from book_fair b group by b.market, b.selection),
  best as (select l.market, l.selection, max(l.odds) as odds from latest l group by l.market, l.selection)
  select b.market, b.selection, b.odds, f.p
    from best b left join fair f on f.market = b.market and f.selection = b.selection;
$$;

-- ─── Prédictions : règlement unique, jamais modifié ensuite ──────────
alter table public.predictions add column closing_market_probability numeric(6, 5)
  check (closing_market_probability is null or closing_market_probability between 0 and 1);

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
    new.closing_odds := null;
    new.closing_market_probability := null;
    new.settlement_note := null;
    return new;
  end if;

  -- UPDATE : seuls les champs de règlement peuvent changer, et plus jamais une fois réglée
  if (new.match_id, new.market, new.selection, new.probability, new.odds_observed, new.bookmaker,
      new.market_probability, new.expected_value, new.consensus, new.models_used, new.engine_version,
      new.inputs_snapshot, new.data_quality_score, new.analysis_run_id, new.created_at, new.kind)
     is distinct from
     (old.match_id, old.market, old.selection, old.probability, old.odds_observed, old.bookmaker,
      old.market_probability, old.expected_value, old.consensus, old.models_used, old.engine_version,
      old.inputs_snapshot, old.data_quality_score, old.analysis_run_id, old.created_at, old.kind) then
    raise exception 'Une prédiction initiale ne peut pas être modifiée rétroactivement.' using errcode = 'P0001';
  end if;
  if old.status in ('won', 'lost', 'void')
     and (new.status, new.closing_odds, new.closing_market_probability, new.settlement_note, new.settled_at)
         is distinct from (old.status, old.closing_odds, old.closing_market_probability, old.settlement_note, old.settled_at) then
    raise exception 'Prédiction déjà réglée.' using errcode = 'P0001';
  end if;
  if old.status <> 'pending' and new.status = 'pending' then
    raise exception 'Une prédiction réglée ou en attente de données ne redevient pas « en attente ».' using errcode = 'P0001';
  end if;
  if new.status in ('won', 'lost', 'void') and new.settled_at is null then
    new.settled_at := now();
  elsif new.status in ('pending', 'unsettled') then
    new.settled_at := null;
  end if;
  return new;
end;
$$;

-- ─── Value bets : résultat de la sélection signalée ─────────────────
alter table public.value_signals
  add column result text check (result is null or result in ('won', 'lost', 'void', 'unsettled')),
  add column closing_odds double precision check (closing_odds is null or closing_odds > 1),
  add column closing_market_probability double precision check (closing_market_probability is null or closing_market_probability between 0 and 1),
  add column settled_at timestamptz,
  add column settlement_note text;

create or replace function private.guard_value_first_detection()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.first_bookmaker, new.first_odds, new.first_expected_value, new.first_market_probability, new.first_detected_at,
      new.match_id, new.engine_output_id, new.market, new.selection, new.model_probability)
     is distinct from
     (old.first_bookmaker, old.first_odds, old.first_expected_value, old.first_market_probability, old.first_detected_at,
      old.match_id, old.engine_output_id, old.market, old.selection, old.model_probability) then
    raise exception 'La première détection d''un value bet est immuable.' using errcode = '42501';
  end if;
  if old.result in ('won', 'lost', 'void')
     and (new.result, new.closing_odds, new.closing_market_probability, new.settled_at, new.settlement_note)
         is distinct from (old.result, old.closing_odds, old.closing_market_probability, old.settled_at, old.settlement_note) then
    raise exception 'Value bet déjà réglé.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ─── Règlement d'une rencontre ───────────────────────────────────────
create or replace function private.settle_match(_match uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m record;
  sc record;
  _cl jsonb;
  _note text;
  _suffix text := '';
  n integer := 0;
  k integer;
begin
  select mt.id, mt.status::text as status, mt.kickoff_at, mt.home_score, mt.away_score, mt.decided_in,
         mt.regular_home_score, mt.regular_away_score, c.kind as competition_kind
    into m
    from public.matches mt join public.competitions c on c.id = mt.competition_id
   where mt.id = _match;
  if not found then
    return 0;
  end if;

  if m.status in ('cancelled', 'abandoned') then
    _note := case m.status when 'cancelled' then 'Rencontre annulée : sans objet.' else 'Rencontre interrompue : sans objet.' end;
    update public.predictions set status = 'void', settlement_note = _note
     where match_id = _match and status in ('pending', 'unsettled');
    get diagnostics k = row_count;
    n := n + k;
    update public.value_signals set result = 'void', settled_at = now(), settlement_note = _note
     where match_id = _match and (result is null or result = 'unsettled');
    get diagnostics k = row_count;
    return n + k;
  end if;
  if m.status <> 'finished' then
    return 0;
  end if;

  select * into sc from private.regular_score(m.status, m.home_score, m.away_score, m.decided_in,
                                              m.regular_home_score, m.regular_away_score, m.competition_kind);

  -- Ligne de clôture (avant le coup d'envoi) et marquage des cotes correspondantes
  select coalesce(jsonb_object_agg(c.market || '|' || c.selection, jsonb_build_object('odds', c.odds, 'p', c.market_probability)), '{}'::jsonb)
    into _cl from private.closing_line(_match, m.kickoff_at) c;
  update public.odds_snapshots o set is_closing = true
   where o.id in (select distinct on (x.market, x.selection, x.bookmaker) x.id
                    from public.odds_snapshots x
                   where x.match_id = _match and x.observed_at < m.kickoff_at
                   order by x.market, x.selection, x.bookmaker, x.observed_at desc, x.id desc)
     and not o.is_closing;

  if sc.home is not null then
    _suffix := case m.decided_in when 'extra_time' then ' (vainqueur désigné en prolongation)'
                                 when 'penalties' then ' (vainqueur désigné aux tirs au but)' else '' end;
    _note := 'Réglée sur le score du temps réglementaire : ' || sc.home || '-' || sc.away || _suffix || '.';
  else
    _note := sc.reason;
  end if;

  update public.predictions p set
    status = (case
      when sc.home is null then 'unsettled'
      when private.selection_won(p.market, p.selection, sc.home, sc.away) then 'won'
      when not private.selection_won(p.market, p.selection, sc.home, sc.away) then 'lost'
      when p.market = 'DNB' and sc.home = sc.away then 'void'
      else 'unsettled' end)::public.prediction_status,
    closing_odds = round(((_cl -> (p.market || '|' || p.selection)) ->> 'odds')::numeric, 3),
    closing_market_probability = round(((_cl -> (p.market || '|' || p.selection)) ->> 'p')::numeric, 5),
    settlement_note = case
      when sc.home is null then _note
      when private.selection_won(p.market, p.selection, sc.home, sc.away) is not null then _note
      when p.market = 'DNB' and sc.home = sc.away then 'Match nul : remboursé (marché « remboursé si nul »).'
      else 'Marché non réglable automatiquement.' end
   where p.match_id = _match and p.status in ('pending', 'unsettled');
  get diagnostics k = row_count;
  n := n + k;

  update public.value_signals v set
    result = case
      when sc.home is null then 'unsettled'
      when private.selection_won(v.market, v.selection, sc.home, sc.away) then 'won'
      when not private.selection_won(v.market, v.selection, sc.home, sc.away) then 'lost'
      else 'unsettled' end,
    closing_odds = ((_cl -> (v.market || '|' || v.selection)) ->> 'odds')::double precision,
    closing_market_probability = ((_cl -> (v.market || '|' || v.selection)) ->> 'p')::double precision,
    settled_at = case when sc.home is not null and private.selection_won(v.market, v.selection, sc.home, sc.away) is not null then now() end,
    settlement_note = case
      when sc.home is null or private.selection_won(v.market, v.selection, sc.home, sc.away) is not null then _note
      else 'Marché non réglable automatiquement.' end,
    active = false
   where v.match_id = _match and (v.result is null or v.result = 'unsettled');
  get diagnostics k = row_count;
  return n + k;
end;
$$;

create or replace function private.trg_settle_match()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.settle_match(new.id);
  exception when others then
    -- Le règlement ne doit jamais empêcher l'import des résultats ; le balayage nocturne réessaiera
    raise warning 'Règlement de la rencontre % impossible : %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create trigger matches_settle
  after update of status, home_score, away_score, decided_in, regular_home_score, regular_away_score on public.matches
  for each row when (new.status in ('finished', 'cancelled', 'abandoned'))
  execute function private.trg_settle_match();

/** Balayage : rencontres terminées, annulées ou interrompues restant à régler. */
create or replace function private.settle_pending()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
  _matches integer := 0;
  _rows integer := 0;
  _state jsonb;
begin
  for r in
    select m.id from public.matches m
     where m.status in ('finished', 'cancelled', 'abandoned') and m.kickoff_at < now()
       and (exists (select 1 from public.predictions p where p.match_id = m.id and p.status in ('pending', 'unsettled'))
            or exists (select 1 from public.value_signals v where v.match_id = m.id and (v.result is null or v.result = 'unsettled')))
     order by m.kickoff_at
  loop
    _rows := _rows + private.settle_match(r.id);
    _matches := _matches + 1;
  end loop;
  _state := jsonb_build_object('lastSweepAt', now(), 'matches', _matches, 'rows', _rows);
  insert into public.app_settings (key, value) values ('settlement_state', _state)
  on conflict (key) do update set value = excluded.value;
  return _state;
end;
$$;

-- ─── Performance des sources : issue du temps réglementaire ──────────
create or replace function private.refresh_source_performance()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _days integer := least(730, greatest(30, coalesce((select (value ->> 'windowDays')::integer from public.app_settings where key = 'consensus'), 180)));
  _n integer;
begin
  delete from public.source_performance where true;
  with fin as (
    select m.id, m.kickoff_at,
           case when s.home > s.away then 'home' when s.home = s.away then 'draw' else 'away' end as outcome
      from public.matches m
      join public.competitions c on c.id = m.competition_id
      cross join lateral private.regular_score(m.status::text, m.home_score, m.away_score, m.decided_in,
                                                m.regular_home_score, m.regular_away_score, c.kind) s
     where m.status = 'finished' and s.home is not null
       and m.kickoff_at <= now() and m.kickoff_at > now() - make_interval(days => _days)
  ), est as (
    (select distinct on (e.match_id) e.match_id, 'germysoft-stats'::text as source, e.probabilities as p
       from public.engine_outputs e join fin on fin.id = e.match_id
      where e.status = 'published' and e.created_at < fin.kickoff_at
      order by e.match_id, e.created_at desc)
    union all
    (select distinct on (o.match_id, o.provider) o.match_id, o.provider, o.analysis -> 'probabilities'
       from public.ai_outputs o join fin on fin.id = o.match_id
      where o.status = 'success' and o.created_at < fin.kickoff_at
      order by o.match_id, o.provider, o.created_at desc)
    union all
    (select distinct on (c.match_id) c.match_id, 'consensus', c.probabilities
       from public.consensus_outputs c join fin on fin.id = c.match_id
      where c.status = 'published' and c.created_at < fin.kickoff_at
      order by c.match_id, c.created_at desc)
  ), scored as (
    select est.match_id, est.source,
           -ln(greatest((est.p ->> fin.outcome)::double precision, 1e-6)) as ll,
           ((est.p ->> 'home')::double precision - (fin.outcome = 'home')::int) ^ 2
             + ((est.p ->> 'draw')::double precision - (fin.outcome = 'draw')::int) ^ 2
             + ((est.p ->> 'away')::double precision - (fin.outcome = 'away')::int) ^ 2 as brier
      from est join fin on fin.id = est.match_id
     where est.p ?& array['home', 'draw', 'away']
  ), agg as (
    select s.source, count(*) as n, avg(s.ll) as ll, avg(s.brier) as brier,
           count(e.ll) as n_paired, avg(s.ll - e.ll) filter (where e.ll is not null) as delta
      from scored s
      left join scored e on e.match_id = s.match_id and e.source = 'germysoft-stats'
     group by s.source
  )
  insert into public.source_performance (source, window_days, n_settled, log_loss, brier, n_paired, delta_log_loss, computed_at)
  select src.source, _days, coalesce(agg.n, 0), agg.ll, agg.brier, coalesce(agg.n_paired, 0),
         case when src.source = 'germysoft-stats' then case when agg.n > 0 then 0 end else agg.delta end, now()
    from (values ('germysoft-stats'), ('openai'), ('anthropic'), ('deepseek'), ('consensus')) as src(source)
    left join agg on agg.source = src.source;
  get diagnostics _n = row_count;
  return _n;
end;
$$;

-- ─── Performance Lab : statistiques suffisantes ──────────────────────
/**
 * Prédictions évaluées : dernier jeu enregistré avant le coup d'envoi pour
 * chaque (rencontre, source, marché), complet (toutes les issues du marché)
 * et réglé (une issue gagnante). Les moyennes et intervalles de confiance sont
 * calculés côté interface à partir de ces sommes (src/lib/stats/performance.ts).
 * Sécurité de l'appelant : les prédictions de consensus et les value bets ne
 * sont comptés que pour les offres qui y ont accès (RLS).
 */
create or replace function public.get_performance(_market text default 'FT_1X2', _days integer default 90, _competition uuid default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  _sources jsonb;
  _value jsonb;
  _backtests jsonb;
  _ai jsonb;
begin
  if private.market_selections(_market) is null then
    raise exception 'Marché non évaluable : %. Marchés possibles : FT_1X2, DNB, OU_x.5, BTTS.', _market using errcode = '22023';
  end if;
  if _days is not null and (_days < 1 or _days > 3650) then
    raise exception 'Période invalide (1 à 3650 jours, ou vide pour tout l''historique).' using errcode = '22023';
  end if;

  with base as (
    select p.match_id, p.kind, p.market, p.created_at, p.selection, p.probability::double precision as p,
           (p.status = 'won') as won, p.closing_market_probability::double precision as cp,
           m.kickoff_at, m.competition_id
      from public.predictions p
      join public.matches m on m.id = p.match_id
     where p.status in ('won', 'lost')
       and (_days is null or m.kickoff_at >= now() - make_interval(days => _days))
       and (_competition is null or m.competition_id = _competition)
  ),
  last_set as (
    select distinct on (b.match_id, b.kind, b.market) b.match_id, b.kind, b.market, b.created_at
      from base b
     order by b.match_id, b.kind, b.market, b.created_at desc
  ),
  r as (
    select b.* from base b
      join last_set l on l.match_id = b.match_id and l.kind = b.kind and l.market = b.market and l.created_at = b.created_at
  ),
  sets as (
    select r.match_id, r.kind, r.market, min(r.kickoff_at) as kickoff_at, (array_agg(r.competition_id))[1] as competition_id,
           count(*) as n_sel, count(*) filter (where r.won) as n_won,
           max(r.p) filter (where r.won) as p_won, max(r.p) as p_max,
           sum((r.p - r.won::int) ^ 2) as brier,
           count(r.cp) as n_cp, max(r.cp) filter (where r.won) as cp_won,
           sum((r.cp - r.won::int) ^ 2) as brier_cp,
           max(r.selection) filter (where r.won) as outcome
      from r
     group by r.match_id, r.kind, r.market
  ),
  scored as (
    select s.match_id, s.kind, s.market, s.kickoff_at, s.competition_id, s.outcome, s.brier,
           -ln(least(1 - 1e-12, greatest(1e-12, s.p_won))) as ll,
           case when s.n_cp = s.n_sel then -ln(least(1 - 1e-12, greatest(1e-12, s.cp_won))) end as ll_m,
           case when s.n_cp = s.n_sel then s.brier_cp end as brier_m,
           (s.p_won >= s.p_max) as hit
      from sets s
     where s.n_won = 1 and s.n_sel = cardinality(private.market_selections(s.market))
  ),
  grouped as (
    select s.*, 'market'::text as level, s.market as key from scored s
    union all
    select s.*, 'overall', '' from scored s where s.market = _market
    union all
    select s.*, 'competition', s.competition_id::text from scored s where s.market = _market
  ),
  agg as (
    select g.kind, g.level, g.key,
           jsonb_build_object(
             'n', count(*),
             'sum_ll', coalesce(sum(g.ll), 0), 'sum_ll2', coalesce(sum(g.ll * g.ll), 0),
             'sum_brier', coalesce(sum(g.brier), 0), 'sum_brier2', coalesce(sum(g.brier * g.brier), 0),
             'hits', count(*) filter (where g.hit),
             'n_paired', count(g.ll_m),
             'sum_ll_market', coalesce(sum(g.ll_m), 0), 'sum_brier_market', coalesce(sum(g.brier_m), 0),
             'sum_dll', coalesce(sum(g.ll - g.ll_m), 0), 'sum_dll2', coalesce(sum((g.ll - g.ll_m) ^ 2), 0),
             'sum_dbrier', coalesce(sum(g.brier - g.brier_m), 0), 'sum_dbrier2', coalesce(sum((g.brier - g.brier_m) ^ 2), 0)
           ) as stats
      from grouped g
     group by g.kind, g.level, g.key
  ),
  outcomes as (
    select o.kind, o.level, o.key, jsonb_object_agg(o.outcome, o.c order by o.outcome) as outcomes
      from (select g.kind, g.level, g.key, g.outcome, count(*) as c from grouped g group by g.kind, g.level, g.key, g.outcome) o
     group by o.kind, o.level, o.key
  ),
  full_agg as (
    select a.kind, a.level, a.key, a.stats || jsonb_build_object('outcomes', coalesce(o.outcomes, '{}'::jsonb)) as stats
      from agg a left join outcomes o on o.kind = a.kind and o.level = a.level and o.key = a.key
  ),
  calib as (
    select r.kind, least(9, floor(r.p * 10))::int as bin, count(*) as n, sum(r.p) as sum_p, count(*) filter (where r.won) as wins
      from r join scored s on s.match_id = r.match_id and s.kind = r.kind and s.market = r.market
     where r.market = _market
     group by r.kind, least(9, floor(r.p * 10))::int
  ),
  weekly as (
    select s.kind, to_char(date_trunc('week', s.kickoff_at at time zone 'UTC'), 'YYYY-MM-DD') as week,
           count(*) as n, sum(s.brier) as sum_brier, count(*) filter (where s.hit) as hits,
           count(s.brier_m) as n_market, coalesce(sum(s.brier_m), 0) as sum_brier_market
      from scored s
     where s.market = _market
     group by s.kind, to_char(date_trunc('week', s.kickoff_at at time zone 'UTC'), 'YYYY-MM-DD')
  ),
  kinds as (select distinct s.kind from scored s)
  select coalesce(jsonb_agg(jsonb_build_object(
           'source', k.kind,
           'overall', (select f.stats from full_agg f where f.kind = k.kind and f.level = 'overall'),
           'by_market', coalesce((select jsonb_agg(jsonb_build_object('market', f.key) || f.stats order by f.key)
                                    from full_agg f where f.kind = k.kind and f.level = 'market'), '[]'::jsonb),
           'by_competition', coalesce((select jsonb_agg(jsonb_build_object('competition_id', f.key, 'name', c.name) || f.stats order by c.name, f.key)
                                         from full_agg f join public.competitions c on c.id::text = f.key
                                        where f.kind = k.kind and f.level = 'competition'), '[]'::jsonb),
           'calibration', coalesce((select jsonb_agg(jsonb_build_object('bin', c.bin, 'n', c.n, 'sum_p', c.sum_p, 'wins', c.wins) order by c.bin)
                                      from calib c where c.kind = k.kind), '[]'::jsonb),
           'weekly', coalesce((select jsonb_agg(jsonb_build_object('week', w.week, 'n', w.n, 'sum_brier', w.sum_brier, 'hits', w.hits,
                                                                   'n_market', w.n_market, 'sum_brier_market', w.sum_brier_market) order by w.week)
                                 from weekly w where w.kind = k.kind), '[]'::jsonb)
         ) order by (k.kind <> 'engine'), k.kind), '[]'::jsonb)
    into _sources
    from kinds k;

  -- Value bets : première détection de chaque (rencontre, marché, sélection), mise fixe hypothétique d'une unité
  with first_signal as (
    select distinct on (v.match_id, v.market, v.selection)
           v.first_odds, v.first_expected_value, v.result, v.closing_odds, v.closing_market_probability, cardinality(v.flags) > 0 as flagged
      from public.value_signals v
      join public.matches m on m.id = v.match_id
     where (_days is null or m.kickoff_at >= now() - make_interval(days => _days))
       and (_competition is null or m.competition_id = _competition)
     order by v.match_id, v.market, v.selection, v.first_detected_at, v.id
  ),
  settled as (
    select f.*, case when f.result = 'won' then f.first_odds - 1 else -1 end as ret,
           case when f.closing_market_probability is not null then f.first_odds * f.closing_market_probability - 1 end as clv
      from first_signal f
     where f.result in ('won', 'lost')
  )
  select jsonb_build_object(
           'n', count(*), 'wins', count(*) filter (where s.result = 'won'),
           'sum_r', coalesce(sum(s.ret), 0), 'sum_r2', coalesce(sum(s.ret * s.ret), 0),
           'sum_odds', coalesce(sum(s.first_odds), 0), 'sum_ev', coalesce(sum(s.first_expected_value), 0),
           'n_clv', count(s.clv), 'sum_clv', coalesce(sum(s.clv), 0), 'sum_clv2', coalesce(sum(s.clv * s.clv), 0),
           'n_close', count(s.closing_odds), 'beat_close', count(*) filter (where s.closing_odds is not null and s.first_odds > s.closing_odds),
           'clean', jsonb_build_object('n', count(*) filter (where not s.flagged), 'wins', count(*) filter (where not s.flagged and s.result = 'won'),
                                       'sum_r', coalesce(sum(s.ret) filter (where not s.flagged), 0),
                                       'sum_r2', coalesce(sum(s.ret * s.ret) filter (where not s.flagged), 0)),
           'flagged', jsonb_build_object('n', count(*) filter (where s.flagged), 'wins', count(*) filter (where s.flagged and s.result = 'won'),
                                         'sum_r', coalesce(sum(s.ret) filter (where s.flagged), 0),
                                         'sum_r2', coalesce(sum(s.ret * s.ret) filter (where s.flagged), 0)),
           'pending', (select count(*) from first_signal f where f.result is null or f.result = 'unsettled')
         )
    into _value
    from settled s;

  -- Backtests du moteur : validation chronologique hors échantillon de chaque exécution
  select coalesce(jsonb_agg(b.item order by b.name), '[]'::jsonb) into _backtests
    from (
      select c.name, jsonb_build_object(
               'competition_id', c.id, 'name', c.name, 'run_at', l.created_at, 'engine_version', l.engine_version,
               'validation', l.validation,
               'history', (select coalesce(jsonb_agg(jsonb_build_object('at', h.created_at,
                                                                        'logLoss', h.validation -> 'ensemble' -> 'logLoss',
                                                                        'baselineLogLoss', h.validation -> 'baseline' -> 'logLoss',
                                                                        'passed', h.validation -> 'passed') order by h.created_at), '[]'::jsonb)
                             from (select r2.created_at, r2.validation from public.engine_runs r2
                                    where r2.competition_id = c.id and r2.validation ->> 'available' = 'true'
                                    order by r2.created_at desc limit 20) h)
             ) as item
        from (select distinct on (r.competition_id) r.competition_id, r.created_at, r.engine_version, r.validation
                from public.engine_runs r
               where r.validation ->> 'available' = 'true'
                 and (_competition is null or r.competition_id = _competition)
               order by r.competition_id, r.created_at desc) l
        join public.competitions c on c.id = l.competition_id
    ) b;

  select coalesce(jsonb_agg(jsonb_build_object('source', sp.source, 'window_days', sp.window_days, 'n', sp.n_settled, 'log_loss', sp.log_loss,
                                               'brier', sp.brier, 'n_paired', sp.n_paired, 'delta_log_loss', sp.delta_log_loss,
                                               'computed_at', sp.computed_at) order by sp.source), '[]'::jsonb)
    into _ai from public.source_performance sp;

  return jsonb_build_object('market', _market, 'days', _days, 'competition', _competition, 'generated_at', now(),
                            'sources', _sources, 'value', _value, 'backtests', _backtests, 'ai', _ai);
end;
$$;

revoke execute on function public.get_performance(text, integer, uuid) from public, anon;
grant execute on function public.get_performance(text, integer, uuid) to authenticated;

-- ─── Administration du règlement ─────────────────────────────────────
create or replace function public.admin_settlement_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'predictions', (select coalesce(jsonb_object_agg(x.kind, x.counts), '{}'::jsonb)
                      from (select p.kind, jsonb_object_agg(p.status, p.c) as counts
                              from (select kind, status::text, count(*) as c from public.predictions group by kind, status) p
                             group by p.kind) x),
    'value', (select coalesce(jsonb_object_agg(coalesce(v.result, 'pending'), v.c), '{}'::jsonb)
                from (select result, count(*) as c from public.value_signals group by result) v),
    'awaiting_result', (select count(distinct p.match_id) from public.predictions p join public.matches m on m.id = p.match_id
                         where p.status = 'pending' and m.kickoff_at < now() - interval '3 hours'),
    'unsettled', (select coalesce(jsonb_agg(u.item order by u.kickoff_at desc), '[]'::jsonb)
                    from (select m.kickoff_at, jsonb_build_object('match_id', m.id, 'title', private.match_title(m.id), 'kickoff_at', m.kickoff_at,
                                                                  'note', min(p.settlement_note), 'count', count(*)) as item
                            from public.predictions p join public.matches m on m.id = p.match_id
                           where p.status = 'unsettled'
                           group by m.id, m.kickoff_at
                           order by m.kickoff_at desc limit 20) u),
    'last_sweep', (select value from public.app_settings where key = 'settlement_state')
  );
end;
$$;

create or replace function public.admin_settle_now()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _r jsonb;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  _r := private.settle_pending();
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'settlement.sweep', 'predictions', null, _r);
  return _r;
end;
$$;

revoke execute on function public.admin_settlement_overview(), public.admin_settle_now() from public, anon;
grant execute on function public.admin_settlement_overview(), public.admin_settle_now() to authenticated;
revoke execute on function private.settle_match(uuid), private.settle_pending(), private.trg_settle_match() from public, anon, authenticated;

-- Rencontres déjà terminées au moment de la migration
select private.settle_pending();
