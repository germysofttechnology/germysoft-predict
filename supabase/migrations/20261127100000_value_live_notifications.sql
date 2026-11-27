-- ═══════════════════════════════════════════════════════════════════
-- Phase 8 : Value Bets, matchs en direct et notifications
--
--  - value_signals : espérances positives détectées entre la dernière sortie
--    publiée du moteur et les dernières cotes (Premium et plus). La première
--    détection est conservée telle quelle pour l'évaluation (Phase 9).
--  - Direct : minute et phase des matchs en cours, synchronisation adaptée
--    au quota du fournisseur (seulement quand des matchs se jouent).
--  - Notifications générées en base : value bets et mouvements de cotes sur
--    les favoris, coups d'envoi, buts et scores finals, analyses IA terminées ;
--    préférences respectées, dédoublonnage, envoi par e-mail facultatif.
-- ═══════════════════════════════════════════════════════════════════

-- ─── Réglages ───────────────────────────────────────────────────────
insert into public.app_settings (key, value) values
  ('alerts', '{"valueMinEv": 0.03, "valueMaxEdge": 0.15, "valueMinDataQuality": 40, "valueNotifyMinEv": 0.05, "oddsMovePoints": 0.05}'),
  ('live', '{"enabled": true, "intervalMinutes": 10, "dailyBudget": 24}'),
  ('email', '{"from": null, "appUrl": null}')
on conflict (key) do nothing;

/** Validation commune des réglages administrateur : {clé: {type, min, max, int, label}}. */
create or replace function private.check_settings(_settings jsonb, _spec jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  k text;
  v jsonb;
  s jsonb;
  n numeric;
begin
  if _settings is null or jsonb_typeof(_settings) <> 'object' then
    raise exception 'Paramètres invalides.' using errcode = '22023';
  end if;
  for k, v in select * from jsonb_each(_settings) loop
    s := _spec -> k;
    if s is null then
      raise exception 'Paramètre inconnu : %. Autorisés : %.', k, (select string_agg(x, ', ') from jsonb_object_keys(_spec) x) using errcode = '22023';
    end if;
    if s ->> 'type' = 'boolean' then
      if jsonb_typeof(v) <> 'boolean' then
        raise exception '% : valeur oui / non attendue.', s ->> 'label' using errcode = '22023';
      end if;
    elsif s ->> 'type' = 'url' then
      if jsonb_typeof(v) = 'null' then
        continue;
      end if;
      if jsonb_typeof(v) <> 'string' or (v #>> '{}') !~ '^https://[^\s<>"]{3,200}$' then
        raise exception '% : adresse https:// attendue.', s ->> 'label' using errcode = '22023';
      end if;
    elsif s ->> 'type' = 'sender' then
      if jsonb_typeof(v) = 'null' then
        continue;
      end if;
      if jsonb_typeof(v) <> 'string'
         or (v #>> '{}') !~ '^([^<>@]{1,60} <[^@\s<>]+@[^@\s<>]+\.[A-Za-z]{2,}>|[^@\s<>]+@[^@\s<>]+\.[A-Za-z]{2,})$' then
        raise exception '% : adresse attendue, par exemple « GermySoft-Predict <alertes@exemple.ci> ».', s ->> 'label' using errcode = '22023';
      end if;
    else
      if jsonb_typeof(v) <> 'number' then
        raise exception '% : valeur numérique attendue.', s ->> 'label' using errcode = '22023';
      end if;
      n := (v #>> '{}')::numeric;
      if n < (s ->> 'min')::numeric or n > (s ->> 'max')::numeric or (coalesce((s ->> 'int')::boolean, false) and n <> trunc(n)) then
        raise exception '% : entre % et %.', s ->> 'label', s ->> 'min',
          (s ->> 'max') || case when coalesce((s ->> 'int')::boolean, false) then ' (nombre entier)' else '' end using errcode = '22023';
      end if;
    end if;
  end loop;
end;
$$;

create or replace function private.save_settings(_key text, _settings jsonb, _spec jsonb, _action text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _next jsonb;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  perform private.check_settings(_settings, _spec);
  _next := coalesce((select value from public.app_settings where key = _key), '{}'::jsonb) || _settings;
  insert into public.app_settings (key, value) values (_key, _next)
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), _action, 'app_settings', _key, _settings);
  return _next;
end;
$$;

create or replace function public.admin_set_alert_settings(_settings jsonb)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.save_settings('alerts', _settings, '{
    "valueMinEv": {"min": 0, "max": 0.5, "label": "Espérance minimale d''un value bet"},
    "valueMaxEdge": {"min": 0.03, "max": 0.5, "label": "Écart maximal avec le marché"},
    "valueMinDataQuality": {"min": 0, "max": 100, "int": true, "label": "Qualité des données minimale"},
    "valueNotifyMinEv": {"min": 0, "max": 0.5, "label": "Espérance minimale pour notifier"},
    "oddsMovePoints": {"min": 0.01, "max": 0.3, "label": "Mouvement de cote notifié"}
  }'::jsonb, 'settings.alerts');
$$;

create or replace function public.admin_set_live_settings(_settings jsonb)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.save_settings('live', _settings, '{
    "enabled": {"type": "boolean", "label": "Synchronisation en direct"},
    "intervalMinutes": {"min": 2, "max": 60, "int": true, "label": "Intervalle"},
    "dailyBudget": {"min": 0, "max": 2000, "int": true, "label": "Requêtes en direct par jour"}
  }'::jsonb, 'settings.live');
$$;

create or replace function public.admin_set_email_settings(_settings jsonb)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.save_settings('email', _settings, '{
    "from": {"type": "sender", "label": "Expéditeur"},
    "appUrl": {"type": "url", "label": "Adresse de l''application"}
  }'::jsonb, 'settings.email');
$$;

-- ─── Mise en forme française des nombres (textes des notifications) ──
create or replace function private.fr_num(_x double precision, _digits integer default 2)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(to_char(round(_x::numeric, _digits), 'FM9999990' || case when _digits > 0 then '.' || repeat('0', _digits) else '' end), '.', ',');
$$;

create or replace function private.fr_pct(_p double precision, _signed boolean default false)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when _signed and _p > 0 then '+' else '' end || private.fr_num(_p * 100, 1) || E' %';
$$;

-- ─── Matchs en direct ───────────────────────────────────────────────
alter table public.matches
  add column live_minute smallint check (live_minute between 0 and 200),
  add column live_phase text check (char_length(live_phase) <= 12),
  add column live_updated_at timestamptz;

create or replace function private.clear_live_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'live' then
    new.live_minute := null;
    new.live_phase := null;
  end if;
  return new;
end;
$$;
create trigger matches_clear_live before update of status on public.matches
  for each row execute function private.clear_live_state();

-- Minute et phase transmises par le fournisseur : [{external_id, elapsed, phase}]
create or replace function public.ingest_live_state(_provider text, _rows jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r jsonb;
  n integer := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(_rows, '[]'::jsonb)) loop
    update public.matches m set
      live_minute = case when jsonb_typeof(r -> 'elapsed') = 'number' then least(200, greatest(0, (r ->> 'elapsed')::numeric))::smallint end,
      live_phase = left(nullif(r ->> 'phase', ''), 12),
      live_updated_at = now()
    from public.external_refs e
    where e.provider = _provider and e.entity_type = 'match' and e.external_id = r ->> 'external_id'
      and m.id = e.entity_id and m.status = 'live';
    if found then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function public.ingest_live_state(text, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_live_state(text, jsonb) to service_role;

/** La synchronisation en direct n'appelle le fournisseur que pendant les matchs, dans le budget fixé. */
create or replace function private.live_sync_due()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s jsonb := coalesce((select value from public.app_settings where key = 'live'), '{}'::jsonb);
  _provider text;
begin
  if coalesce((s ->> 'enabled')::boolean, true) = false then
    return false;
  end if;
  select id into _provider from public.provider_status where kind = 'sports_data' and enabled limit 1;
  if _provider is null then
    return false;
  end if;
  if not exists (
    select 1 from public.matches m join public.competitions c on c.id = m.competition_id
     where c.active and c.provider_refs ? _provider
       and (m.status = 'live' or (m.status = 'scheduled' and m.kickoff_at between now() - interval '150 minutes' and now() + interval '5 minutes'))
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.sync_runs
     where job = 'live' and started_at > now() - make_interval(mins => coalesce((s ->> 'intervalMinutes')::integer, 10)) + interval '30 seconds'
  ) then
    return false;
  end if;
  return (select count(*) from public.sync_runs where job = 'live' and started_at >= date_trunc('day', now()))
         < coalesce((s ->> 'dailyBudget')::integer, 24);
end;
$$;
revoke all on function private.live_sync_due() from public, anon, authenticated;

-- ─── Notifications ──────────────────────────────────────────────────
alter type public.notification_kind add value if not exists 'match';

alter table public.notifications
  add column dedup_key text check (char_length(dedup_key) <= 160),
  add column email_status text check (email_status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  add column emailed_at timestamptz,
  add column email_error text check (char_length(email_error) <= 300);
create unique index notifications_dedup_idx on public.notifications (user_id, dedup_key) where dedup_key is not null;
create index notifications_email_pending_idx on public.notifications (created_at) where email_status in ('pending', 'sending');

alter table public.profiles alter column notification_prefs
  set default '{"odds_alerts": true, "analysis_done": true, "match_updates": true, "email": false}'::jsonb;

/**
 * Crée une notification si la préférence correspondante est active (absente = active),
 * jamais deux fois pour la même clé. Alertes de cotes : jamais pendant une auto-exclusion.
 */
create or replace function private.notify(
  _user uuid, _kind public.notification_kind, _pref text, _title text, _body text, _link text, _dedup text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _prefs jsonb;
  _id uuid;
begin
  select notification_prefs into _prefs from public.profiles where id = _user;
  if not found then
    return false;
  end if;
  if _pref is not null and coalesce((_prefs ->> _pref)::boolean, true) = false then
    return false;
  end if;
  if _kind = 'odds' and exists (select 1 from public.responsible_gaming where user_id = _user and self_excluded_until > now()) then
    return false;
  end if;
  insert into public.notifications (user_id, kind, title, body, link, dedup_key, email_status)
  values (_user, _kind, left(_title, 200), left(coalesce(_body, ''), 600), _link, _dedup,
          case when coalesce((_prefs ->> 'email')::boolean, false) then 'pending' end)
  on conflict (user_id, dedup_key) where dedup_key is not null do nothing
  returning id into _id;
  return _id is not null;
end;
$$;

/** Abonnés d'une rencontre : favoris rencontre ou équipe, et compétition si demandé. */
create or replace function private.match_followers(_match uuid, _with_competition boolean, _matches_only boolean default false)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct f.user_id
    from public.favorites f
    join public.matches m on m.id = _match
   where (f.entity_type = 'match' and f.entity_id = m.id::text)
      or (not _matches_only and f.entity_type = 'team' and f.entity_id in (m.home_team_id::text, m.away_team_id::text))
      or (not _matches_only and _with_competition and f.entity_type = 'competition' and f.entity_id = m.competition_id::text);
$$;

create or replace function private.user_plan_at_least(_user uuid, _tier public.plan_tier)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private._has_role(_user, 'admin')
      or coalesce((select rank from public.plans where id = private._plan_of(_user)), 0)
         >= (select rank from public.plans where id = _tier);
$$;

create or replace function private.match_title(_match uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select h.name || ' – ' || a.name
    from public.matches m join public.teams h on h.id = m.home_team_id join public.teams a on a.id = m.away_team_id
   where m.id = _match;
$$;

-- ─── Value bets ─────────────────────────────────────────────────────
create table public.value_signals (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  engine_output_id uuid not null references public.engine_outputs (id) on delete cascade,
  market text not null,
  selection text not null,
  label text not null default '',
  -- Valeurs courantes (dernières cotes)
  bookmaker text not null,
  odds double precision not null check (odds > 1),
  model_probability double precision not null check (model_probability > 0 and model_probability < 1),
  market_probability double precision check (market_probability > 0 and market_probability < 1),
  expected_value double precision not null,
  peak_expected_value double precision not null,
  flags text[] not null default '{}',
  data_quality smallint,
  uncertainty_level text,
  -- Première détection : jamais modifiée (évaluation de la Phase 9)
  first_bookmaker text not null,
  first_odds double precision not null,
  first_expected_value double precision not null,
  first_market_probability double precision,
  first_detected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  active boolean not null default true,
  unique (engine_output_id, market, selection)
);
create index value_signals_active_idx on public.value_signals (active, expected_value desc);
create index value_signals_match_idx on public.value_signals (match_id);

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
  return new;
end;
$$;
create trigger value_signals_immutable before update on public.value_signals
  for each row execute function private.guard_value_first_detection();

alter table public.value_signals enable row level security;
create policy "value_signals_select_premium" on public.value_signals for select to authenticated
  using ((select private.plan_at_least('premium')));
revoke all on public.value_signals from anon, authenticated;
grant select on public.value_signals to authenticated;

/**
 * Candidats value bet (calcul pur, identique à src/lib/stats/valueBets.ts) :
 * dernière cote de chaque bookmaker, meilleure cote (puis nom du bookmaker),
 * probabilité du marché sans marge moyennée sur les bookmakers complets,
 * espérance = probabilité du modèle × meilleure cote − 1.
 * Marchés : 1X2, plus/moins 0,5 à 4,5, les deux marquent.
 */
create or replace function private.value_candidates(_markets jsonb, _odds jsonb, _min_ev double precision)
returns table (
  market text, selection text, label text, bookmaker text, odds double precision,
  model_probability double precision, market_probability double precision, expected_value double precision
)
language sql
immutable
set search_path = ''
as $$
  with sel as (
    select x.m as market,
           case when x.m = 'FT_1X2' then array['home', 'draw', 'away'] when x.m = 'BTTS' then array['yes', 'no'] else array['over', 'under'] end as selections
      from (select distinct o ->> 'market' as m from jsonb_array_elements(coalesce(_odds, '[]'::jsonb)) o) x
     where x.m in ('FT_1X2', 'BTTS') or x.m ~ '^OU_[0-4]\.5$'
  ),
  latest as (
    select distinct on (o ->> 'bookmaker', o ->> 'market', o ->> 'selection')
           o ->> 'bookmaker' as bookmaker, o ->> 'market' as market, o ->> 'selection' as selection, (o ->> 'odds')::double precision as odds
      from jsonb_array_elements(coalesce(_odds, '[]'::jsonb)) o
      join sel s on s.market = o ->> 'market' and (o ->> 'selection') = any (s.selections)
     where jsonb_typeof(o -> 'odds') in ('number', 'string') and (o ->> 'odds')::double precision > 1
     order by o ->> 'bookmaker', o ->> 'market', o ->> 'selection', (o ->> 'observed_at')::timestamptz desc nulls last
  ),
  complete as (
    select l.market, l.bookmaker
      from latest l join sel s on s.market = l.market
     group by l.market, l.bookmaker, s.selections
    having count(*) = cardinality(s.selections)
  ),
  book_fair as (
    select l.market, l.selection, (1 / l.odds) / sum(1 / l.odds) over (partition by l.market, l.bookmaker) as p
      from latest l join complete c on c.market = l.market and c.bookmaker = l.bookmaker
  ),
  fair as (
    select b.market, b.selection, avg(b.p) as p from book_fair b group by b.market, b.selection
  ),
  best as (
    select distinct on (l.market, l.selection) l.market, l.selection, l.bookmaker, l.odds
      from latest l
     order by l.market, l.selection, l.odds desc, l.bookmaker
  ),
  model as (
    select m ->> 'market' as market, m ->> 'selection' as selection, coalesce(m ->> 'label', '') as label, (m ->> 'probability')::double precision as p
      from jsonb_array_elements(coalesce(_markets, '[]'::jsonb)) m
     where jsonb_typeof(m -> 'probability') = 'number'
  )
  select b.market, b.selection, mo.label, b.bookmaker, b.odds, mo.p, f.p, mo.p * b.odds - 1
    from best b
    join model mo on mo.market = b.market and mo.selection = b.selection
    left join fair f on f.market = b.market and f.selection = b.selection
   where mo.p > 0 and mo.p < 1 and mo.p * b.odds - 1 >= _min_ev
   order by mo.p * b.odds - 1 desc, b.market, b.selection;
$$;

create or replace function private.notify_value(_signal bigint)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s record;
  u record;
  n integer := 0;
  _title text;
  _body text;
begin
  select v.*, m.kickoff_at into s from public.value_signals v join public.matches m on m.id = v.match_id where v.id = _signal;
  if not found then
    return 0;
  end if;
  _title := 'Value bet : ' || private.match_title(s.match_id);
  _body := s.label || ' à ' || private.fr_num(s.odds) || ' (' || s.bookmaker || ') : ' || private.fr_pct(s.model_probability) || ' selon le moteur'
        || case when s.market_probability is not null then ' contre ' || private.fr_pct(s.market_probability) || ' pour le marché' else '' end
        || ', espérance estimée ' || private.fr_pct(s.expected_value, true) || '. Estimation, pas un gain garanti.';
  for u in select f.user_id from private.match_followers(s.match_id, true) f loop
    if private.user_plan_at_least(u.user_id, 'premium')
       and private.notify(u.user_id, 'odds', 'odds_alerts', _title, _body, '/value-bets',
                          'value:' || s.match_id || ':' || s.market || ':' || s.selection) then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

/** Recalcule les value bets d'une rencontre à venir à partir de la dernière sortie du moteur et des cotes. */
create or replace function private.refresh_value_signals(_match uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _m record;
  _e record;
  _s jsonb := coalesce((select value from public.app_settings where key = 'alerts'), '{}'::jsonb);
  _odds jsonb;
  c record;
  _flags text[];
  _id bigint;
  _new boolean;
  _seen text[] := array[]::text[];
begin
  select id, status, kickoff_at,
         case when jsonb_typeof(data_quality -> 'score') = 'number' then (data_quality ->> 'score')::numeric end as dq
    into _m from public.matches where id = _match;
  if _m.id is null then
    return 0;
  end if;
  if _m.status <> 'scheduled' or _m.kickoff_at <= now() then
    update public.value_signals set active = false where match_id = _match and active;
    return 0;
  end if;

  select id, status, payload, uncertainty_level into _e
    from public.engine_outputs where match_id = _match order by created_at desc limit 1;
  update public.value_signals set active = false where match_id = _match and active and engine_output_id is distinct from _e.id;
  if _e.id is null or _e.status <> 'published' then
    update public.value_signals set active = false where match_id = _match and active;
    return 0;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('market', o.market, 'selection', o.selection, 'bookmaker', o.bookmaker,
                                               'odds', o.odds, 'observed_at', o.observed_at)), '[]'::jsonb)
    into _odds
    from public.odds_snapshots o
   where o.match_id = _match and (o.market in ('FT_1X2', 'BTTS') or o.market ~ '^OU_[0-4]\.5$');

  for c in select * from private.value_candidates(_e.payload -> 'markets', _odds, coalesce((_s ->> 'valueMinEv')::double precision, 0.03)) loop
    _flags := array_remove(array[
      case when c.market_probability is not null and c.model_probability - c.market_probability > coalesce((_s ->> 'valueMaxEdge')::double precision, 0.15) then 'edge' end,
      case when _m.dq is null or _m.dq < coalesce((_s ->> 'valueMinDataQuality')::numeric, 40) then 'quality' end,
      case when _e.uncertainty_level = 'élevée' then 'uncertainty' end
    ], null);
    insert into public.value_signals (match_id, engine_output_id, market, selection, label, bookmaker, odds, model_probability,
                                      market_probability, expected_value, peak_expected_value, flags, data_quality, uncertainty_level,
                                      first_bookmaker, first_odds, first_expected_value, first_market_probability)
    values (_match, _e.id, c.market, c.selection, c.label, c.bookmaker, c.odds, c.model_probability, c.market_probability,
            c.expected_value, c.expected_value, _flags, _m.dq, _e.uncertainty_level,
            c.bookmaker, c.odds, c.expected_value, c.market_probability)
    on conflict (engine_output_id, market, selection) do update set
      bookmaker = excluded.bookmaker,
      odds = excluded.odds,
      market_probability = excluded.market_probability,
      expected_value = excluded.expected_value,
      peak_expected_value = greatest(public.value_signals.peak_expected_value, excluded.expected_value),
      flags = excluded.flags,
      data_quality = excluded.data_quality,
      last_seen_at = now(),
      active = true
    returning id, (xmax = 0) into _id, _new;
    _seen := _seen || (c.market || '|' || c.selection);
    if _new and cardinality(_flags) = 0 and c.expected_value >= coalesce((_s ->> 'valueNotifyMinEv')::double precision, 0.05) then
      perform private.notify_value(_id);
    end if;
  end loop;

  update public.value_signals set active = false
   where engine_output_id = _e.id and active and not ((market || '|' || selection) = any (_seen));
  return cardinality(_seen);
end;
$$;

/** Mouvement de la probabilité sans marge du 1X2 depuis l'ouverture, notifié aux abonnés de la rencontre. */
create or replace function private.check_odds_movement(_match uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _threshold double precision := coalesce((select (value ->> 'oddsMovePoints')::double precision from public.app_settings where key = 'alerts'), 0.05);
  r record;
  u record;
  n integer := 0;
  _title text;
begin
  if not exists (select 1 from public.matches where id = _match and status = 'scheduled' and kickoff_at > now()) then
    return 0;
  end if;
  for r in
    with snaps as (
      select o.bookmaker, o.selection, o.odds::double precision as odds, o.observed_at
        from public.odds_snapshots o
       where o.match_id = _match and o.market = 'FT_1X2' and o.selection in ('home', 'draw', 'away') and o.odds > 1
    ),
    opening as (select distinct on (bookmaker, selection) bookmaker, selection, odds from snaps order by bookmaker, selection, observed_at),
    latest as (select distinct on (bookmaker, selection) bookmaker, selection, odds from snaps order by bookmaker, selection, observed_at desc),
    books as (
      select o.bookmaker from opening o join latest l on l.bookmaker = o.bookmaker and l.selection = o.selection
       group by o.bookmaker having count(*) = 3
    ),
    fair_open as (
      select o.selection, (1 / o.odds) / sum(1 / o.odds) over (partition by o.bookmaker) as p
        from opening o where o.bookmaker in (select bookmaker from books)
    ),
    fair_now as (
      select l.selection, (1 / l.odds) / sum(1 / l.odds) over (partition by l.bookmaker) as p
        from latest l where l.bookmaker in (select bookmaker from books)
    )
    select f.selection, avg(f.p) as p_open, (select avg(x.p) from fair_now x where x.selection = f.selection) as p_now
      from fair_open f group by f.selection
  loop
    if r.p_now is null or abs(r.p_now - r.p_open) < _threshold then
      continue;
    end if;
    _title := 'Mouvement de cote : ' || private.match_title(_match);
    for u in select f.user_id from private.match_followers(_match, false) f loop
      if private.notify(u.user_id, 'odds', 'odds_alerts', _title,
           case r.selection when 'home' then 'Victoire domicile' when 'draw' then 'Match nul' else 'Victoire extérieur' end
             || ' : probabilité du marché passée de ' || private.fr_pct(r.p_open) || ' à ' || private.fr_pct(r.p_now) || ' depuis l''ouverture.',
           '/matchs-du-jour',
           'odds-move:' || _match || ':' || r.selection || ':' || case when r.p_now > r.p_open then 'up' else 'down' end) then
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end;
$$;

/** Après un import de cotes : value bets et mouvements, isolés (une erreur n'annule jamais l'import). */
create or replace function private.after_odds_ingest(_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _id uuid;
begin
  foreach _id in array coalesce(_ids, array[]::uuid[]) loop
    begin
      perform private.refresh_value_signals(_id);
      perform private.check_odds_movement(_id);
    exception when others then
      raise warning 'Alertes de cotes non calculées pour % : %', _id, sqlerrm;
    end;
  end loop;
end;
$$;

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
  perform private.after_odds_ingest(_ids);
  return n;
end;
$$;
revoke execute on function public.ingest_odds(text, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_odds(text, jsonb) to service_role;

create or replace function private.on_engine_output_value()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.refresh_value_signals(new.match_id);
  exception when others then
    raise warning 'Value bets non calculés pour % : %', new.match_id, sqlerrm;
  end;
  return null;
end;
$$;
create trigger engine_outputs_value after insert on public.engine_outputs
  for each row execute function private.on_engine_output_value();

-- ─── Événements des rencontres suivies ──────────────────────────────
create or replace function private.on_match_progress()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  _title text := private.match_title(new.id);
  _score text;
begin
  begin
    _score := coalesce(new.home_score::text, '?') || '-' || coalesce(new.away_score::text, '?');
    if new.status is distinct from old.status then
      if new.status <> 'scheduled' then
        update public.value_signals set active = false where match_id = new.id and active;
      end if;
      if old.status = 'scheduled' and new.status = 'live' then
        for u in select f.user_id from private.match_followers(new.id, false) f loop
          perform private.notify(u.user_id, 'match', 'match_updates', 'Coup d''envoi : ' || _title, 'La rencontre a commencé.', '/live', 'kickoff:' || new.id);
        end loop;
      elsif new.status = 'finished' then
        for u in select f.user_id from private.match_followers(new.id, false) f loop
          perform private.notify(u.user_id, 'match', 'match_updates', 'Score final : ' || _title,
            'Résultat : ' || replace(_score, '-', ' – ') || '.', '/live', 'final:' || new.id);
        end loop;
      end if;
    elsif new.status = 'live' and new.home_score is not null and new.away_score is not null
          and (new.home_score, new.away_score) is distinct from (old.home_score, old.away_score)
          and new.home_score + new.away_score > 0 then
      for u in select f.user_id from private.match_followers(new.id, false, true) f loop
        perform private.notify(u.user_id, 'match', 'match_updates', 'But : ' || _title,
          'Score : ' || replace(_score, '-', ' – ') || case when new.live_minute is not null then ' (' || new.live_minute || 'e minute)' else '' end || '.',
          '/live', 'score:' || new.id || ':' || _score);
      end loop;
    end if;
  exception when others then
    raise warning 'Notifications de la rencontre % non créées : %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
create trigger matches_progress_notify after update of status, home_score, away_score on public.matches
  for each row execute function private.on_match_progress();

create or replace function private.on_ai_analysis_done()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _kick timestamptz;
begin
  if new.kind = 'ai' and new.requested_by is not null and new.status in ('done', 'partial') and old.status not in ('done', 'partial') then
    begin
      select kickoff_at into _kick from public.matches where id = new.match_id;
      perform private.notify(new.requested_by, 'analysis', 'analysis_done', 'Analyse IA terminée : ' || private.match_title(new.match_id),
        case when new.status = 'done' then 'Les analyses des IA activées sont disponibles.' else 'Une partie des IA a répondu ; les autres sont en échec.' end,
        '/predictions?date=' || to_char(_kick at time zone 'UTC', 'YYYY-MM-DD') || '&match=' || new.match_id, 'ai:' || new.id);
    exception when others then
      raise warning 'Notification d''analyse non créée : %', sqlerrm;
    end;
  end if;
  return null;
end;
$$;
create trigger analysis_runs_notify after update of status on public.analysis_runs
  for each row execute function private.on_ai_analysis_done();

-- ─── Envoi des e-mails (Edge Function notify-email, service uniquement) ──
alter table public.provider_status drop constraint provider_status_kind_check;
alter table public.provider_status add constraint provider_status_kind_check check (kind in ('ai', 'sports_data', 'odds', 'engine', 'email'));
insert into public.provider_status (id, kind, name, role, message) values
  ('resend', 'email', 'Resend', 'Envoi des notifications par e-mail', 'Ajoutez RESEND_API_KEY dans Supabase Secrets, renseignez l''expéditeur puis lancez un test de connexion.')
on conflict (id) do nothing;

create or replace function public.email_claim_batch(_limit integer default 25)
returns table (id uuid, email text, display_name text, kind text, title text, body text, link text, created_at timestamptz)
language sql
volatile
security definer
set search_path = ''
as $$
  with c as (
    select n.id from public.notifications n
     where n.email_status = 'pending'
     order by n.created_at
     limit greatest(1, least(coalesce(_limit, 25), 100))
     for update skip locked
  ), u as (
    update public.notifications n set email_status = 'sending' from c where n.id = c.id returning n.id, n.user_id, n.kind, n.title, n.body, n.link, n.created_at
  )
  select u.id, p.email, p.display_name, u.kind::text, u.title, u.body, u.link, u.created_at
    from u join public.profiles p on p.id = u.user_id;
$$;

create or replace function public.email_mark(_id uuid, _ok boolean, _error text default null)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.notifications set
    email_status = case when _ok then 'sent' else 'failed' end,
    emailed_at = case when _ok then now() end,
    email_error = case when _ok then null else left(coalesce(_error, 'Échec de l''envoi.'), 300) end
  where id = _id and email_status = 'sending';
$$;

create or replace function public.email_release(_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.notifications set email_status = 'pending' where id = _id and email_status = 'sending';
$$;

create or replace function public.email_record_health(_ok boolean, _latency_ms integer, _message text)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.provider_status set
    state = case when _ok then 'connected' when _message ilike '%RESEND_API_KEY%' or _message ilike '%expéditeur%' then 'missing_config' else 'error' end::public.provider_state,
    last_checked_at = case when _ok then now() else last_checked_at end,
    last_latency_ms = _latency_ms,
    last_error = case when _ok then null else left(_message, 300) end,
    message = left(_message, 300),
    updated_at = now()
  where id = 'resend';
$$;

revoke execute on function public.email_claim_batch(integer) from public, anon, authenticated;
revoke execute on function public.email_mark(uuid, boolean, text) from public, anon, authenticated;
revoke execute on function public.email_record_health(boolean, integer, text) from public, anon, authenticated;
revoke execute on function public.email_release(uuid) from public, anon, authenticated;
grant execute on function public.email_release(uuid) to service_role;
grant execute on function public.email_claim_batch(integer) to service_role;
grant execute on function public.email_mark(uuid, boolean, text) to service_role;
grant execute on function public.email_record_health(boolean, integer, text) to service_role;

-- ─── Maintenance, recalcul et vue d'ensemble administrateur ─────────
create or replace function private.run_alerts_maintenance()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _expired integer;
  _deleted integer;
  _skipped integer;
begin
  update public.value_signals v set active = false
    from public.matches m
   where m.id = v.match_id and v.active and (m.kickoff_at <= now() or m.status <> 'scheduled');
  get diagnostics _expired = row_count;
  delete from public.notifications where created_at < now() - interval '120 days';
  get diagnostics _deleted = row_count;
  update public.notifications set email_status = 'skipped', email_error = 'Non envoyé sous 24 h : service d''e-mail indisponible ou non configuré.'
   where email_status in ('pending', 'sending') and created_at < now() - interval '24 hours';
  get diagnostics _skipped = row_count;
  return jsonb_build_object('value_expired', _expired, 'notifications_deleted', _deleted, 'emails_skipped', _skipped);
end;
$$;
revoke all on function private.run_alerts_maintenance() from public, anon, authenticated;

create or replace function public.admin_recompute_value_bets()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _id uuid;
  _matches integer := 0;
  _signals integer := 0;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  for _id in
    select m.id from public.matches m
     where m.status = 'scheduled' and m.kickoff_at > now()
       and exists (select 1 from public.engine_outputs e where e.match_id = m.id)
  loop
    _signals := _signals + private.refresh_value_signals(_id);
    _matches := _matches + 1;
  end loop;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'value_bets.recompute', 'value_signals', null, jsonb_build_object('matches', _matches, 'signals', _signals));
  return jsonb_build_object('matches', _matches, 'signals', _signals);
end;
$$;

create or replace function public.admin_alerts_overview()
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
    'value_active', (select count(*) from public.value_signals where active),
    'value_flagged', (select count(*) from public.value_signals where active and cardinality(flags) > 0),
    'value_detected_7d', (select count(*) from public.value_signals where first_detected_at > now() - interval '7 days'),
    'notifications_24h', coalesce((select jsonb_object_agg(kind, n) from (select kind::text, count(*) n from public.notifications
                                    where created_at > now() - interval '24 hours' group by kind) x), '{}'::jsonb),
    'emails_24h', coalesce((select jsonb_object_agg(email_status, n) from (select email_status, count(*) n from public.notifications
                             where email_status is not null and created_at > now() - interval '24 hours' group by email_status) x), '{}'::jsonb),
    'live_runs_today', (select count(*) from public.sync_runs where job = 'live' and started_at >= date_trunc('day', now())),
    'live_last_run', (select jsonb_build_object('started_at', started_at, 'status', status, 'items', items_processed, 'error', error)
                        from public.sync_runs where job = 'live' order by started_at desc limit 1),
    'live_matches', (select count(*) from public.matches where status = 'live')
  );
end;
$$;

revoke execute on function public.admin_set_alert_settings(jsonb) from public, anon;
revoke execute on function public.admin_set_live_settings(jsonb) from public, anon;
revoke execute on function public.admin_set_email_settings(jsonb) from public, anon;
revoke execute on function public.admin_recompute_value_bets() from public, anon;
revoke execute on function public.admin_alerts_overview() from public, anon;
grant execute on function public.admin_set_alert_settings(jsonb) to authenticated;
grant execute on function public.admin_set_live_settings(jsonb) to authenticated;
grant execute on function public.admin_set_email_settings(jsonb) to authenticated;
grant execute on function public.admin_recompute_value_bets() to authenticated;
grant execute on function public.admin_alerts_overview() to authenticated;

revoke all on function private.check_settings(jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.save_settings(text, jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function private.notify(uuid, public.notification_kind, text, text, text, text, text) from public, anon, authenticated;
revoke all on function private.match_followers(uuid, boolean, boolean) from public, anon, authenticated;
revoke all on function private.user_plan_at_least(uuid, public.plan_tier) from public, anon, authenticated;
revoke all on function private.match_title(uuid) from public, anon, authenticated;
revoke all on function private.value_candidates(jsonb, jsonb, double precision) from public, anon, authenticated;
revoke all on function private.notify_value(bigint) from public, anon, authenticated;
revoke all on function private.refresh_value_signals(uuid) from public, anon, authenticated;
revoke all on function private.check_odds_movement(uuid) from public, anon, authenticated;
revoke all on function private.after_odds_ingest(uuid[]) from public, anon, authenticated;
