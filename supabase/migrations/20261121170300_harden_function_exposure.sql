-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 2.4 : durcissement (suite aux advisors Supabase).
--  • Les fonctions d'autorisation internes quittent le schéma « public »
--    (exposé par l'API REST) pour un schéma « private » non exposé.
--    Les politiques RLS continuent de les utiliser.
--  • Seules restent appelables en RPC les fonctions prévues pour le client :
--    get_my_account, consume_quota, admin_set_staff_role, admin_set_plan.
--  • Index des clés étrangères signalées.
-- ════════════════════════════════════════════════════════════════════

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- 1. Déplacement (les politiques référencent les fonctions par OID : elles suivent)
alter function public._has_role(uuid, public.staff_role) set schema private;
alter function public._plan_of(uuid) set schema private;
alter function public.is_admin() set schema private;
alter function public.plan_at_least(public.plan_tier) set schema private;
alter function public.is_self_excluded() set schema private;
alter function public.current_plan() set schema private;

-- 2. Corps réécrits avec les nouveaux noms qualifiés
create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select private._has_role((select auth.uid()), 'admin'); $$;

create or replace function private.current_plan()
returns public.plan_tier language sql stable security definer set search_path = ''
as $$ select private._plan_of((select auth.uid())); $$;

create or replace function private.plan_at_least(_tier public.plan_tier)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_admin()
      or (select rank from public.plans where id = private._plan_of((select auth.uid())))
         >= (select rank from public.plans where id = _tier);
$$;

create or replace function public.consume_quota(_metric text, _amount integer default 1)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _uid uuid := (select auth.uid());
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
  if private.is_self_excluded() then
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

create or replace function public.get_my_account()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select auth.uid()) is null then null else jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid())),
    'plan', (select to_jsonb(pl) - 'updated_at' from public.plans pl where pl.id = private._plan_of((select auth.uid()))),
    'staff_roles', coalesce((select jsonb_agg(r.role) from public.user_roles r where r.user_id = (select auth.uid())), '[]'::jsonb),
    'usage_today', coalesce((select jsonb_object_agg(u.metric, u.used) from public.usage_counters u
                              where u.user_id = (select auth.uid()) and u.period_start = (now() at time zone 'utc')::date), '{}'::jsonb),
    'responsible_gaming', (select to_jsonb(g) from public.responsible_gaming g where g.user_id = (select auth.uid()))
  ) end;
$$;

create or replace function public.admin_set_staff_role(_target uuid, _role public.staff_role, _grant boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if _target = (select auth.uid()) and _role = 'admin' and not _grant then
    raise exception 'Un administrateur ne peut pas retirer son propre rôle.' using errcode = 'P0001';
  end if;
  if _grant then
    insert into public.user_roles (user_id, role, granted_by) values (_target, _role, (select auth.uid()))
    on conflict do nothing;
  else
    delete from public.user_roles where user_id = _target and role = _role;
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), case when _grant then 'role.grant' else 'role.revoke' end, 'user', _target::text,
          jsonb_build_object('role', _role));
end;
$$;

create or replace function public.admin_set_plan(_target uuid, _plan public.plan_tier, _period_end timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  update public.subscriptions set status = 'canceled'
   where user_id = _target and status in ('active', 'trialing', 'past_due');
  insert into public.subscriptions (user_id, plan_id, status, current_period_end, provider)
  values (_target, _plan, 'active', _period_end, 'admin');
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'subscription.set', 'user', _target::text,
          jsonb_build_object('plan', _plan, 'period_end', _period_end));
end;
$$;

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
  if private._has_role(new.user_id, 'admin') then
    return new;
  end if;
  select (quotas ->> 'favorites_max')::integer into _max from public.plans where id = private._plan_of(new.user_id);
  select count(*) into _count from public.favorites where user_id = new.user_id;
  if _max is not null and _count >= _max then
    raise exception 'Limite de % favoris atteinte pour votre offre.', _max using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- 3. Offres : lecture publique sans appel de fonction pour les visiteurs
drop policy "plans_select_all" on public.plans;
create policy "plans_select_active" on public.plans for select to anon, authenticated using (active);
create policy "plans_select_admin" on public.plans for select to authenticated using (private.is_admin());

-- 4. Droits d'exécution du schéma privé
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.plan_at_least(public.plan_tier) to authenticated;

-- Fonctions RPC publiques : uniquement pour les comptes connectés
revoke execute on function public.consume_quota(text, integer) from public, anon;
revoke execute on function public.get_my_account() from public, anon;
revoke execute on function public.admin_set_staff_role(uuid, public.staff_role, boolean) from public, anon;
revoke execute on function public.admin_set_plan(uuid, public.plan_tier, timestamptz) from public, anon;
revoke execute on function public.guard_favorites_limit() from public, anon, authenticated;

-- 5. Index des clés étrangères
create index if not exists matches_sport_idx on public.matches (sport_id);
create index if not exists model_estimates_market_idx on public.model_estimates (market);
create index if not exists odds_market_idx on public.odds_snapshots (market);
create index if not exists subscriptions_plan_idx on public.subscriptions (plan_id);
create index if not exists user_roles_granted_by_idx on public.user_roles (granted_by);
