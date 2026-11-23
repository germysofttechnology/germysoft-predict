-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 6 : consensus des modèles.
--  • Pas de vote majoritaire : moyenne pondérée, médiane, écart, écart-type,
--    indice de désaccord, niveau de confiance, divergences expliquées ;
--  • poids issus de la performance mesurée sur des rencontres réglées,
--    appariée au moteur statistique et rétrécie vers « poids égaux » tant que
--    l'historique est court (aucun poids inventé) ;
--  • il faut le moteur statistique (validé hors échantillon) et au moins une IA ;
--  • recalcul automatique après chaque exécution du moteur et chaque analyse IA ;
--  • prédictions de consensus immuables, enregistrées avant le coup d'envoi.
-- La même méthode existe en TypeScript (src/lib/stats/consensus.ts, démo) ;
-- les deux sont vérifiées sur supabase/tests/consensus_vectors.json.
-- ════════════════════════════════════════════════════════════════════

-- ─── Prédictions : distinction moteur / consensus ────────────────────
alter table public.predictions add column kind text not null default 'engine' check (kind in ('engine', 'consensus'));
create index predictions_match_kind_idx on public.predictions (match_id, kind, market, created_at desc);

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
      new.inputs_snapshot, new.data_quality_score, new.analysis_run_id, new.created_at, new.kind)
     is distinct from
     (old.match_id, old.market, old.selection, old.probability, old.odds_observed, old.bookmaker,
      old.market_probability, old.expected_value, old.consensus, old.models_used, old.engine_version,
      old.inputs_snapshot, old.data_quality_score, old.analysis_run_id, old.created_at, old.kind) then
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

-- Le consensus est inclus à partir de l'offre Premium : ses prédictions aussi
drop policy if exists "predictions_select_auth" on public.predictions;
create policy "predictions_select_engine_or_premium" on public.predictions for select to authenticated
  using (kind = 'engine' or (select private.plan_at_least('premium')));

-- ─── Sorties du consensus ────────────────────────────────────────────
create table public.consensus_outputs (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  version text not null,
  status text not null check (status in ('published', 'insufficient')),
  reason text,
  sources text[] not null default '{}',
  probabilities jsonb,
  disagreement_index numeric(7, 3),
  disagreement_level text check (disagreement_level is null or disagreement_level in ('faible', 'modéré', 'élevé')),
  confidence text check (confidence is null or confidence in ('faible', 'modérée', 'élevée')),
  -- Résultat complet : poids, médiane, écart, écart-type, divergences, marché, entrées horodatées
  payload jsonb not null,
  signature text not null,
  predictions_inserted integer not null default 0,
  created_at timestamptz not null default now(),
  constraint consensus_published_has_probabilities check (status <> 'published' or probabilities is not null)
);
create index consensus_outputs_match_idx on public.consensus_outputs (match_id, created_at desc);

create view public.latest_consensus with (security_invoker = true) as
  select distinct on (match_id) *
    from public.consensus_outputs
   order by match_id, created_at desc;

-- ─── Performance mesurée des sources (rencontres réglées) ────────────
create table public.source_performance (
  source text primary key check (source in ('germysoft-stats', 'openai', 'anthropic', 'deepseek', 'consensus')),
  window_days integer not null,
  n_settled integer not null default 0,
  log_loss double precision,
  brier double precision,
  -- Rencontres où la source et le moteur avaient tous deux une estimation avant le coup d'envoi
  n_paired integer not null default 0,
  -- Log loss moyenne de la source moins celle du moteur, sur ces mêmes rencontres (négatif = meilleure)
  delta_log_loss double precision,
  computed_at timestamptz not null default now()
);

insert into public.app_settings (key, value) values
  ('consensus', '{"tau": 0.05, "floorWeight": 0.05, "priorStrength": 50, "minPairedMatches": 30, "divergencePoints": 8, "windowDays": 180}');

alter table public.consensus_outputs enable row level security;
alter table public.source_performance enable row level security;
revoke all on public.consensus_outputs, public.latest_consensus, public.source_performance from anon, authenticated;
grant select on public.consensus_outputs, public.latest_consensus, public.source_performance to authenticated;
create policy "consensus_outputs_select_premium" on public.consensus_outputs for select to authenticated
  using ((select private.plan_at_least('premium')));
-- Transparence de la méthode : la performance mesurée est visible de tous les comptes
create policy "source_performance_select_auth" on public.source_performance for select to authenticated using (true);

-- ═══ Calcul du consensus (fonction pure) ═════════════════════════════
create or replace function private.consensus_prob(_v jsonb)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(_v) = 'number' and (_v::text)::double precision between 0 and 1 then (_v::text)::double precision end;
$$;

create or replace function private.consensus_insufficient(_reason text, _src jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'status', 'insufficient', 'reason', _reason, 'version', 'gs-consensus-6.0.0',
    'sources', coalesce((select jsonb_agg(x -> 'source') from jsonb_array_elements(_src) x), '[]'::jsonb),
    'weights', '[]'::jsonb, 'probabilities', null, 'median', null, 'spread', null, 'sd', null,
    'over25', null, 'bttsYes', null, 'disagreementIndex', null, 'disagreementLevel', null, 'confidence', null,
    'favorite', null, 'divergences', '[]'::jsonb, 'market', null, 'inputs', _src);
$$;

create or replace function private.consensus_compute(_inputs jsonb, _basis jsonb, _settings jsonb, _engine_uncertainty text, _market jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  _tau double precision := coalesce((_settings ->> 'tau')::double precision, 0.05);
  _floor double precision := coalesce((_settings ->> 'floorWeight')::double precision, 0.05);
  _k double precision := coalesce((_settings ->> 'priorStrength')::double precision, 50);
  _min integer := coalesce((_settings ->> 'minPairedMatches')::integer, 30);
  _div double precision := coalesce((_settings ->> 'divergencePoints')::double precision, 8);
  _order constant text[] := array['germysoft-stats', 'openai', 'anthropic', 'deepseek'];
  _src jsonb;
  _n integer;
  _weights jsonb;
  _ph double precision;
  _pd double precision;
  _pa double precision;
  _tot double precision;
  _median jsonb;
  _spread jsonb;
  _sd jsonb;
  _sdmax double precision;
  _index double precision;
  _level text;
  _o25 double precision;
  _btts double precision;
  _fav text;
  _div_list jsonb;
  _mkt jsonb := null;
  _conf text;
begin
  -- Performance : objet indexé par source (un tableau [{source, nPaired, deltaLogLoss}] est accepté)
  if jsonb_typeof(_basis) = 'array' then
    select coalesce(jsonb_object_agg(b ->> 'source', b), '{}'::jsonb) into _basis from jsonb_array_elements(_basis) b;
  end if;
  _basis := coalesce(_basis, '{}'::jsonb);

  -- Entrées valides seulement (une estimation incohérente est écartée, jamais corrigée), dans l'ordre des sources
  select coalesce(jsonb_agg(x order by array_position(_order, x ->> 'source')), '[]'::jsonb) into _src
    from jsonb_array_elements(coalesce(_inputs, '[]'::jsonb)) x
   where x ->> 'source' = any(_order)
     and private.consensus_prob(x -> 'probabilities' -> 'home') is not null
     and private.consensus_prob(x -> 'probabilities' -> 'draw') is not null
     and private.consensus_prob(x -> 'probabilities' -> 'away') is not null;
  _n := jsonb_array_length(_src);

  if not exists (select 1 from jsonb_array_elements(_src) x where x ->> 'source' = 'germysoft-stats') then
    return private.consensus_insufficient('Le moteur statistique n''a pas publié d''estimation validée : pas de consensus sans cette référence.', _src);
  end if;
  if _n < 2 then
    return private.consensus_insufficient('Aucune analyse IA valide pour cette rencontre : le consensus attend au moins une IA.', _src);
  end if;

  -- Poids : exp(−Δ rétréci / τ), Δ = écart de log loss au moteur, rétréci n/(n+k) ; plancher puis normalisation
  with s as (
    select x ->> 'source' as source, ord,
           coalesce((_basis -> (x ->> 'source') ->> 'nPaired')::integer, 0) as n,
           (_basis -> (x ->> 'source') ->> 'deltaLogLoss')::double precision as delta
      from jsonb_array_elements(_src) with ordinality t(x, ord)
  ), u as (
    select s.*, (s.source <> 'germysoft-stats' and s.delta is not null and s.n >= _min) as usable from s
  ), r as (
    select u.*, case when u.usable then u.n::double precision / (u.n + _k) * u.delta else 0 end as shrunk from u
  ), e as (
    select r.*, exp(-r.shrunk / _tau) as raw from r
  ), f as (
    select e.*, greatest(e.raw / sum(e.raw) over (), _floor) as fl from e
  ), g as (
    select f.*, f.fl / sum(f.fl) over () as w from f
  )
  select jsonb_agg(jsonb_build_object(
           'source', source, 'weight', w,
           'basis', case when source = 'germysoft-stats' then 'référence' when usable then 'performance' else 'égal' end,
           'nPaired', n, 'shrunkDelta', shrunk) order by ord)
    into _weights from g;

  -- Moyenne pondérée, médiane, écart, écart-type
  with v as (
    select (x -> 'probabilities' ->> 'home')::double precision as h,
           (x -> 'probabilities' ->> 'draw')::double precision as d,
           (x -> 'probabilities' ->> 'away')::double precision as a,
           private.consensus_prob(x -> 'over25') as o25,
           private.consensus_prob(x -> 'bttsYes') as bt,
           (select (y ->> 'weight')::double precision from jsonb_array_elements(_weights) y where y ->> 'source' = x ->> 'source') as w
      from jsonb_array_elements(_src) x
  )
  select sum(w * h), sum(w * d), sum(w * a),
         jsonb_build_object('home', percentile_cont(0.5) within group (order by h), 'draw', percentile_cont(0.5) within group (order by d),
                            'away', percentile_cont(0.5) within group (order by a)),
         jsonb_build_object('home', max(h) - min(h), 'draw', max(d) - min(d), 'away', max(a) - min(a)),
         jsonb_build_object('home', stddev_samp(h), 'draw', stddev_samp(d), 'away', stddev_samp(a)),
         greatest(stddev_samp(h), stddev_samp(d), stddev_samp(a)),
         case when count(o25) >= 2 then sum(w * o25) filter (where o25 is not null) / sum(w) filter (where o25 is not null) end,
         case when count(bt) >= 2 then sum(w * bt) filter (where bt is not null) / sum(w) filter (where bt is not null) end
    into _ph, _pd, _pa, _median, _spread, _sd, _sdmax, _o25, _btts
    from v;
  _tot := _ph + _pd + _pa;
  _ph := _ph / _tot;
  _pd := _pd / _tot;
  _pa := _pa / _tot;

  _index := _sdmax * 100;
  _level := case when _index < 3 then 'faible' when _index < 6 then 'modéré' else 'élevé' end;
  _fav := case when _ph >= _pd and _ph >= _pa then 'home' when _pd >= _pa then 'draw' else 'away' end;
  _conf := case when _level = 'élevé' or _engine_uncertainty = 'élevée' then 'faible'
                when _level = 'faible' and _engine_uncertainty = 'faible' and _n >= 3 then 'élevée'
                else 'modérée' end;

  -- Divergences : écart maximal d'une source au consensus, avec les facteurs qu'elle avance
  with d as (
    select x, abs((x -> 'probabilities' ->> 'home')::double precision - _ph) as dh,
              abs((x -> 'probabilities' ->> 'draw')::double precision - _pd) as dd,
              abs((x -> 'probabilities' ->> 'away')::double precision - _pa) as da,
           ord
      from jsonb_array_elements(_src) with ordinality t(x, ord)
  ), s as (
    select x, ord, case when dh >= dd and dh >= da then 'home' when dd >= da then 'draw' else 'away' end as sel, greatest(dh, dd, da) as m
      from d
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'source', x ->> 'source', 'selection', sel,
           'sourceProbability', (x -> 'probabilities' ->> sel)::double precision,
           'consensusProbability', case sel when 'home' then _ph when 'draw' then _pd else _pa end,
           'diffPoints', ((x -> 'probabilities' ->> sel)::double precision - case sel when 'home' then _ph when 'draw' then _pd else _pa end) * 100,
           'factors', coalesce((select jsonb_agg(fa order by o) from jsonb_array_elements(coalesce(x -> 'factors', '[]'::jsonb)) with ordinality q(fa, o) where o <= 2), '[]'::jsonb)
         ) order by ord), '[]'::jsonb)
    into _div_list
    from s where m * 100 >= _div;

  if private.consensus_prob(_market -> 'home') is not null and private.consensus_prob(_market -> 'draw') is not null
     and private.consensus_prob(_market -> 'away') is not null then
    _mkt := jsonb_build_object('probabilities', _market, 'diffPoints', jsonb_build_object(
              'home', (_ph - (_market ->> 'home')::double precision) * 100,
              'draw', (_pd - (_market ->> 'draw')::double precision) * 100,
              'away', (_pa - (_market ->> 'away')::double precision) * 100));
  end if;

  return jsonb_build_object(
    'status', 'published', 'reason', null, 'version', 'gs-consensus-6.0.0',
    'sources', (select jsonb_agg(x -> 'source') from jsonb_array_elements(_src) x),
    'weights', _weights,
    'probabilities', jsonb_build_object('home', _ph, 'draw', _pd, 'away', _pa),
    'median', _median, 'spread', _spread, 'sd', _sd,
    'over25', _o25, 'bttsYes', _btts,
    'disagreementIndex', _index, 'disagreementLevel', _level, 'confidence', _conf, 'favorite', _fav,
    'divergences', _div_list, 'market', _mkt, 'inputs', _src,
    'engineUncertainty', _engine_uncertainty);
end;
$$;

-- ═══ Cotes : meilleure cote et probabilité sans marge (moyenne des bookmakers complets) ═
create or replace function private.market_quotes(_match_id uuid, _market text)
returns table (selection text, best numeric, bookmaker text, fair double precision)
language sql
stable
security definer
set search_path = ''
as $$
  with sel as (
    select unnest(case _market when 'FT_1X2' then array['home', 'draw', 'away'] when 'BTTS' then array['yes', 'no'] else array['over', 'under'] end) as s
  ), latest as (
    select distinct on (o.bookmaker, o.selection) o.bookmaker, o.selection, o.odds
      from public.odds_snapshots o
     where o.match_id = _match_id and o.market = _market and o.odds > 1 and o.selection in (select s from sel)
     order by o.bookmaker, o.selection, o.observed_at desc
  ), complete as (
    select l.bookmaker from latest l group by l.bookmaker having count(*) = (select count(*) from sel)
  ), fair as (
    select l.selection, (1 / l.odds::double precision) / sum(1 / l.odds::double precision) over (partition by l.bookmaker) as f
      from latest l where l.bookmaker in (select c.bookmaker from complete c)
  ), best as (
    select distinct on (l.selection) l.selection, l.odds, l.bookmaker from latest l order by l.selection, l.odds desc, l.bookmaker
  )
  select sel.s, b.odds, b.bookmaker, (select avg(fa.f) from fair fa where fa.selection = sel.s)
    from sel left join best b on b.selection = sel.s;
$$;

-- ═══ Performance des sources sur les rencontres réglées ══════════════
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
           case when m.home_score > m.away_score then 'home' when m.home_score = m.away_score then 'draw' else 'away' end as outcome
      from public.matches m
     where m.status = 'finished' and m.home_score is not null and m.away_score is not null
       and m.kickoff_at <= now() and m.kickoff_at > now() - make_interval(days => _days)
  ), est as (
    -- Dernière estimation de chaque source enregistrée avant le coup d'envoi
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

-- ═══ Consensus d'une rencontre : calcul, enregistrement, prédictions ══
create or replace function private.refresh_consensus(_match_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m record;
  _eng record;
  _ai jsonb;
  _inputs jsonb;
  _basis jsonb;
  _settings jsonb := coalesce((select value from public.app_settings where key = 'consensus'), '{}'::jsonb);
  _market jsonb := null;
  _res jsonb;
  _sig text;
  _prev_sig text;
  _prev jsonb;
  _prev_models text;
  _models text[];
  _changed boolean;
  _inserted integer := 0;
  _p jsonb;
  _q record;
  _cid uuid;
begin
  select id, kickoff_at, status, data_quality into m from public.matches where id = _match_id;
  -- Avant le coup d'envoi uniquement : un consensus ne se recalcule pas après coup
  if m.id is null or m.status <> 'scheduled' or m.kickoff_at <= now() then
    return jsonb_build_object('action', 'skipped', 'reason', 'not_scheduled');
  end if;

  -- Dernière analyse réussie de chaque IA
  select coalesce(jsonb_agg(jsonb_build_object(
           'source', a.provider, 'probabilities', a.analysis -> 'probabilities',
           'over25', a.analysis -> 'over25', 'bttsYes', a.analysis -> 'bttsYes',
           'at', a.created_at, 'model', a.model, 'factors', coalesce(a.analysis -> 'keyFactors', '[]'::jsonb),
           'confidence', a.analysis ->> 'confidence')), '[]'::jsonb)
    into _ai
    from (select distinct on (o.provider) o.provider, o.analysis, o.created_at, o.model
            from public.ai_outputs o
           where o.match_id = _match_id and o.status = 'success'
           order by o.provider, o.created_at desc) a;
  -- Sans aucune analyse IA, il n'y a rien à agréger : le moteur reste la seule estimation
  if jsonb_array_length(_ai) = 0 then
    return jsonb_build_object('action', 'skipped', 'reason', 'no_ai');
  end if;

  select e.status, e.probabilities, e.uncertainty_level, e.created_at, e.engine_version, e.payload
    into _eng
    from public.engine_outputs e where e.match_id = _match_id order by e.created_at desc limit 1;

  _inputs := case when _eng.status = 'published' then jsonb_build_array(jsonb_build_object(
               'source', 'germysoft-stats', 'probabilities', _eng.probabilities,
               'over25', (select x -> 'probability' from jsonb_array_elements(coalesce(_eng.payload -> 'markets', '[]'::jsonb)) x
                           where x ->> 'market' = 'OU_2.5' and x ->> 'selection' = 'over' limit 1),
               'bttsYes', (select x -> 'probability' from jsonb_array_elements(coalesce(_eng.payload -> 'markets', '[]'::jsonb)) x
                            where x ->> 'market' = 'BTTS' and x ->> 'selection' = 'yes' limit 1),
               'at', _eng.created_at, 'model', _eng.engine_version, 'factors', '[]'::jsonb))
             else '[]'::jsonb end || _ai;

  select coalesce(jsonb_object_agg(sp.source, jsonb_build_object('nPaired', sp.n_paired, 'deltaLogLoss', sp.delta_log_loss)), '{}'::jsonb)
    into _basis from public.source_performance sp;

  select case when count(*) = 3 and count(q.fair) = 3 then jsonb_object_agg(q.selection, q.fair) end
    into _market from private.market_quotes(_match_id, 'FT_1X2') q;

  _res := private.consensus_compute(_inputs, _basis, _settings,
                                    case when _eng.status = 'published' then _eng.uncertainty_level end, _market);
  if _res ->> 'status' = 'insufficient' and _eng.status is not null and _eng.status <> 'published' then
    _res := jsonb_set(_res, '{reason}', to_jsonb(format('Le moteur statistique n''a pas publié d''estimation pour cette rencontre (%s) : pas de consensus sans cette référence.',
                                                       case _eng.status when 'insufficient_data' then 'historique insuffisant' when 'not_validated' then 'non validé sur l''historique' else _eng.status end)));
  end if;

  -- Aucun changement des estimations ni des poids : rien à enregistrer
  _sig := md5(jsonb_build_array(_res -> 'status', _res -> 'reason', _res -> 'sources', _res -> 'weights', _res -> 'probabilities',
                                _res -> 'over25', _res -> 'bttsYes', _res -> 'market')::text);
  select c.signature into _prev_sig from public.consensus_outputs c where c.match_id = _match_id order by c.created_at desc limit 1;
  if _prev_sig = _sig then
    return jsonb_build_object('action', 'unchanged', 'status', _res ->> 'status');
  end if;

  insert into public.consensus_outputs (match_id, version, status, reason, sources, probabilities, disagreement_index, disagreement_level, confidence, payload, signature)
  values (_match_id, _res ->> 'version', _res ->> 'status', _res ->> 'reason',
          array(select jsonb_array_elements_text(_res -> 'sources')), _res -> 'probabilities',
          round((_res ->> 'disagreementIndex')::numeric, 3), _res ->> 'disagreementLevel', _res ->> 'confidence', _res, _sig)
  returning id into _cid;

  if _res ->> 'status' = 'published' then
    -- Nouveau jeu de prédictions seulement si le 1X2 bouge d'au moins 2 points ou si les sources changent
    _models := array(select jsonb_array_elements_text(_res -> 'sources'));
    select jsonb_object_agg(s.selection, s.probability), max(s.models) into _prev, _prev_models
      from (select distinct on (p.selection) p.selection, p.probability, array_to_string(p.models_used, ',') as models
              from public.predictions p
             where p.match_id = _match_id and p.kind = 'consensus' and p.market = 'FT_1X2'
             order by p.selection, p.created_at desc) s;
    _changed := _prev is null
             or array_to_string(_models, ',') is distinct from _prev_models
             or exists (select 1 from jsonb_each_text(_res -> 'probabilities') x
                         where abs(x.value::numeric - coalesce((_prev ->> x.key)::numeric, -1)) >= 0.02);
    if _changed then
      for _p in
        select jsonb_build_object('market', v.market, 'selection', v.selection, 'probability', v.p)
          from (values
                  ('FT_1X2', 'home', (_res -> 'probabilities' ->> 'home')::double precision),
                  ('FT_1X2', 'draw', (_res -> 'probabilities' ->> 'draw')::double precision),
                  ('FT_1X2', 'away', (_res -> 'probabilities' ->> 'away')::double precision),
                  ('OU_2.5', 'over', (_res ->> 'over25')::double precision),
                  ('OU_2.5', 'under', 1 - (_res ->> 'over25')::double precision),
                  ('BTTS', 'yes', (_res ->> 'bttsYes')::double precision),
                  ('BTTS', 'no', 1 - (_res ->> 'bttsYes')::double precision)) as v(market, selection, p)
         where v.p is not null
      loop
        select q.best, q.bookmaker, q.fair into _q from private.market_quotes(_match_id, _p ->> 'market') q where q.selection = _p ->> 'selection';
        insert into public.predictions (match_id, market, selection, probability, odds_observed, bookmaker, market_probability, expected_value,
                                        consensus, models_used, engine_version, inputs_snapshot, data_quality_score, kind)
        values (_match_id, _p ->> 'market', _p ->> 'selection', round((_p ->> 'probability')::numeric, 5),
                _q.best, _q.bookmaker, round(_q.fair::numeric, 5),
                case when _q.best is not null then round(((_p ->> 'probability')::numeric * _q.best - 1), 5) end,
                jsonb_build_object('consensus_output_id', _cid, 'weights', _res -> 'weights', 'median', _res -> 'median', 'spread', _res -> 'spread',
                                   'sd', _res -> 'sd', 'disagreementIndex', _res -> 'disagreementIndex', 'disagreementLevel', _res -> 'disagreementLevel',
                                   'confidence', _res -> 'confidence'),
                _models, _res ->> 'version',
                jsonb_build_object('inputs', _res -> 'inputs', 'settings', _settings, 'engineUncertainty', _res -> 'engineUncertainty'),
                nullif(m.data_quality ->> 'score', '')::smallint, 'consensus');
        _inserted := _inserted + 1;
      end loop;
      update public.consensus_outputs set predictions_inserted = _inserted where id = _cid;
    end if;
  end if;

  return jsonb_build_object('action', 'inserted', 'status', _res ->> 'status', 'consensus_output_id', _cid, 'predictions_inserted', _inserted);
end;
$$;

-- ═══ Déclencheurs : après le moteur et après chaque analyse IA ═══════
-- Une erreur du consensus n'annule jamais l'enregistrement du moteur ou des IA.
create or replace function private.trg_consensus_engine()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.refresh_consensus(new.match_id);
  exception when others then
    raise warning 'Consensus non recalculé pour %: %', new.match_id, sqlerrm;
  end;
  return null;
end;
$$;

create or replace function private.trg_consensus_ai()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.refresh_consensus(new.match_id);
  exception when others then
    raise warning 'Consensus non recalculé pour %: %', new.match_id, sqlerrm;
  end;
  return null;
end;
$$;

create trigger engine_outputs_consensus after insert on public.engine_outputs
  for each row execute function private.trg_consensus_engine();
create trigger analysis_runs_consensus after update of status on public.analysis_runs
  for each row when (new.kind = 'ai' and old.status = 'running' and new.status in ('done', 'partial'))
  execute function private.trg_consensus_ai();

-- ═══ Maintenance : performance puis consensus des rencontres à venir ═
create or replace function private.run_consensus_maintenance()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _id uuid;
  _r jsonb;
  _matches integer := 0;
  _inserted integer := 0;
  _published integer := 0;
  _predictions integer := 0;
begin
  perform private.refresh_source_performance();
  for _id in
    select distinct o.match_id
      from public.ai_outputs o join public.matches mt on mt.id = o.match_id
     where o.status = 'success' and mt.status = 'scheduled' and mt.kickoff_at > now()
  loop
    _r := private.refresh_consensus(_id);
    _matches := _matches + 1;
    if _r ->> 'action' = 'inserted' then
      _inserted := _inserted + 1;
      _predictions := _predictions + coalesce((_r ->> 'predictions_inserted')::integer, 0);
      if _r ->> 'status' = 'published' then _published := _published + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('matches', _matches, 'updated', _inserted, 'published', _published, 'predictions_inserted', _predictions,
                            'computed_at', now());
end;
$$;

-- ═══ Administration ══════════════════════════════════════════════════
create or replace function public.admin_recompute_consensus()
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
  _r := private.run_consensus_maintenance();
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'consensus.recompute', 'consensus', 'all', _r);
  return _r;
end;
$$;

create or replace function public.admin_set_consensus_settings(_settings jsonb)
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
  if exists (select 1 from jsonb_object_keys(_settings) k
              where k not in ('tau', 'floorWeight', 'priorStrength', 'minPairedMatches', 'divergencePoints', 'windowDays')) then
    raise exception 'Paramètre inconnu. Autorisés : tau, floorWeight, priorStrength, minPairedMatches, divergencePoints, windowDays.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(_settings) e where jsonb_typeof(e.value) <> 'number') then
    raise exception 'Les paramètres du consensus sont numériques.' using errcode = '22023';
  end if;
  if _settings ? 'tau' then
    _n := (_settings ->> 'tau')::numeric;
    if _n < 0.01 or _n > 0.5 then raise exception 'Température : entre 0,01 et 0,5.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'floorWeight' then
    _n := (_settings ->> 'floorWeight')::numeric;
    if _n < 0 or _n > 0.2 then raise exception 'Poids minimal : entre 0 et 0,2.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'priorStrength' then
    _n := (_settings ->> 'priorStrength')::numeric;
    if _n < 0 or _n > 1000 or _n <> trunc(_n) then raise exception 'Force de l''a priori : entier entre 0 et 1 000.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'minPairedMatches' then
    _n := (_settings ->> 'minPairedMatches')::numeric;
    if _n < 5 or _n > 1000 or _n <> trunc(_n) then raise exception 'Rencontres minimales : entier entre 5 et 1 000.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'divergencePoints' then
    _n := (_settings ->> 'divergencePoints')::numeric;
    if _n < 2 or _n > 30 then raise exception 'Seuil de divergence : entre 2 et 30 points.' using errcode = '22023'; end if;
  end if;
  if _settings ? 'windowDays' then
    _n := (_settings ->> 'windowDays')::numeric;
    if _n < 30 or _n > 730 or _n <> trunc(_n) then raise exception 'Fenêtre de mesure : entier entre 30 et 730 jours.' using errcode = '22023'; end if;
  end if;

  select value into _current from public.app_settings where key = 'consensus';
  _next := coalesce(_current, '{}'::jsonb) || _settings;
  insert into public.app_settings (key, value) values ('consensus', _next)
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'consensus.settings', 'app_settings', 'consensus', jsonb_build_object('before', _current, 'after', _next));
  return _next;
end;
$$;

-- ─── Droits d'exécution ──────────────────────────────────────────────
revoke all on function private.consensus_prob(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.consensus_insufficient(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.consensus_compute(jsonb, jsonb, jsonb, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.market_quotes(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.refresh_source_performance() from public, anon, authenticated, service_role;
revoke all on function private.refresh_consensus(uuid) from public, anon, authenticated, service_role;
revoke all on function private.trg_consensus_engine() from public, anon, authenticated, service_role;
revoke all on function private.trg_consensus_ai() from public, anon, authenticated, service_role;
revoke all on function private.run_consensus_maintenance() from public, anon, authenticated, service_role;

revoke execute on function public.admin_recompute_consensus() from public, anon;
revoke execute on function public.admin_set_consensus_settings(jsonb) from public, anon;
grant execute on function public.admin_recompute_consensus() to authenticated;
grant execute on function public.admin_set_consensus_settings(jsonb) to authenticated;
