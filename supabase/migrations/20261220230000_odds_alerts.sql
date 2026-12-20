-- GermySoft-Predict — Alertes de cotes personnalisées.
-- L'utilisateur choisit une rencontre à venir, une issue 1X2 et un seuil :
--   · « au moins » : la meilleure cote observée atteint ou dépasse le seuil ;
--   · « au plus »  : la meilleure cote observée descend au seuil ou en dessous.
-- Vérification par private.check_odds_alerts (planifiée séparément). Une alerte se déclenche une seule fois.
-- La notification passe par private.notify : préférences et auto-exclusion sont respectées.

create table public.odds_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  match_id uuid not null references public.matches (id) on delete cascade,
  market text not null default 'FT_1X2' references public.markets (code),
  selection text not null check (selection in ('home', 'draw', 'away')),
  direction text not null check (direction in ('at_least', 'at_most')),
  threshold numeric(8, 3) not null check (threshold > 1 and threshold <= 1000),
  active boolean not null default true,
  triggered_at timestamptz,
  triggered_odds numeric(8, 3),
  created_at timestamptz not null default now()
);

-- Comptage des alertes actives d'un utilisateur, lu hors RLS pour éviter une récursion de politique.
create function private.count_active_odds_alerts(_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.odds_alerts a where a.user_id = _user and a.active;
$$;

revoke all on function private.count_active_odds_alerts(uuid) from public;
grant execute on function private.count_active_odds_alerts(uuid) to authenticated;

create index odds_alerts_user_idx on public.odds_alerts (user_id, created_at desc);
create index odds_alerts_active_idx on public.odds_alerts (match_id) where active;

alter table public.odds_alerts enable row level security;

create policy "odds_alerts_select_own" on public.odds_alerts
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "odds_alerts_insert_open_match" on public.odds_alerts
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and active
    and triggered_at is null
    and exists (select 1 from public.matches m where m.id = match_id and m.status = 'scheduled' and m.kickoff_at > now())
    and private.count_active_odds_alerts((select auth.uid())) < 20
  );

create policy "odds_alerts_delete_own" on public.odds_alerts
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.odds_alerts from anon;
grant select, insert, delete on public.odds_alerts to authenticated;

-- Vérification des alertes (appelée par pg_cron). Retourne le nombre de notifications créées.
create or replace function private.check_odds_alerts()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  a record;
  best numeric;
  sent integer := 0;
  label text;
begin
  for a in
    select oa.id, oa.user_id, oa.match_id, oa.market, oa.selection, oa.direction, oa.threshold,
           th.name as home_name, ta.name as away_name
      from public.odds_alerts oa
      join public.matches m on m.id = oa.match_id
      join public.teams th on th.id = m.home_team_id
      join public.teams ta on ta.id = m.away_team_id
     where oa.active
       and m.status = 'scheduled'
       and m.kickoff_at > now()
  loop
    select max(s.odds) into best
      from public.odds_snapshots s
     where s.match_id = a.match_id
       and s.market = a.market
       and s.selection = a.selection
       and s.observed_at > now() - interval '6 hours';

    if best is null then
      continue;
    end if;
    if not ((a.direction = 'at_least' and best >= a.threshold) or (a.direction = 'at_most' and best <= a.threshold)) then
      continue;
    end if;

    label := case a.selection when 'home' then '1' when 'draw' then 'X' else '2' end;
    if private.notify(
         a.user_id, 'odds', 'odds_alerts',
         'Alerte de cote : ' || a.home_name || ' – ' || a.away_name,
         'Issue ' || label || ' à ' || round(best, 2)::text || ' (seuil ' || round(a.threshold, 2)::text || ').',
         '/matchs-du-jour',
         'odds-alert:' || a.id::text
       )
       or exists (select 1 from public.notifications n where n.user_id = a.user_id and n.dedup_key = 'odds-alert:' || a.id::text)
    then
      update public.odds_alerts set active = false, triggered_at = now(), triggered_odds = best where id = a.id;
      sent := sent + 1;
    end if;
  end loop;
  return sent;
end;
$$;

revoke all on function private.check_odds_alerts() from public;

-- Lecture pour l'interface : noms des équipes avec les alertes de l'utilisateur (SECURITY INVOKER, RLS appliquée).
create or replace function public.get_odds_alerts()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', oa.id,
             'match_id', oa.match_id,
             'selection', oa.selection,
             'direction', oa.direction,
             'threshold', oa.threshold,
             'active', oa.active,
             'triggered_at', oa.triggered_at,
             'triggered_odds', oa.triggered_odds,
             'created_at', oa.created_at,
             'kickoff_at', m.kickoff_at,
             'home_name', th.name,
             'away_name', ta.name
           )
           order by oa.created_at desc
         ), '[]'::jsonb)
    from public.odds_alerts oa
    join public.matches m on m.id = oa.match_id
    join public.teams th on th.id = m.home_team_id
    join public.teams ta on ta.id = m.away_team_id;
$$;

revoke all on function public.get_odds_alerts() from public;
revoke all on function public.get_odds_alerts() from anon;
grant execute on function public.get_odds_alerts() to authenticated;
