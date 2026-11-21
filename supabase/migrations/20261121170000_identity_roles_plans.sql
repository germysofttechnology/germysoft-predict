-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 2.1 : identité, rôles, offres, quotas,
-- jeu responsable, audit.
-- Principes : RLS sur toutes les tables, fonctions SECURITY DEFINER avec
-- search_path vide, aucune écriture sensible possible depuis le client.
-- ════════════════════════════════════════════════════════════════════

-- ─── Types ───────────────────────────────────────────────────────────
create type public.plan_tier as enum ('free', 'starter', 'premium', 'expert');
create type public.staff_role as enum ('admin', 'support');
create type public.subscription_status as enum ('active', 'trialing', 'past_due', 'canceled', 'expired');

-- ─── Utilitaire updated_at ───────────────────────────────────────────
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ─── Offres (Free, Starter, Premium, Expert) ─────────────────────────
create table public.plans (
  id public.plan_tier primary key,
  name text not null,
  rank smallint not null unique,
  description text not null,
  -- Prix non fixé tant que GermySoft-Technology ne l'a pas décidé
  monthly_price_xof integer check (monthly_price_xof is null or monthly_price_xof >= 0),
  -- Quotas journaliers et plafonds, appliqués côté serveur (consume_quota, triggers)
  quotas jsonb not null,
  features jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
comment on table public.plans is 'Offres d''abonnement. Les quotas sont des valeurs par défaut ajustables par un administrateur.';

create trigger plans_updated_at before update on public.plans
  for each row execute function public.set_updated_at();

-- ─── Profils ─────────────────────────────────────────────────────────
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 80),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  timezone text not null default 'Africa/Abidjan',
  locale text not null default 'fr' check (locale in ('fr', 'en')),
  age_confirmed_at timestamptz,
  terms_accepted_at timestamptz,
  notification_prefs jsonb not null default '{"odds_alerts": true, "analysis_done": true, "email": false}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- ─── Rôles du personnel (séparés du profil pour empêcher l'auto-promotion) ─
create table public.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.staff_role not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

-- ─── Abonnements ─────────────────────────────────────────────────────
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  plan_id public.plan_tier not null references public.plans (id),
  status public.subscription_status not null default 'active',
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  provider text,
  provider_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index subscriptions_one_current_per_user
  on public.subscriptions (user_id) where status in ('active', 'trialing', 'past_due');

create trigger subscriptions_updated_at before update on public.subscriptions
  for each row execute function public.set_updated_at();

-- ─── Consommation des quotas ─────────────────────────────────────────
create table public.usage_counters (
  user_id uuid not null references auth.users (id) on delete cascade,
  metric text not null,
  period_start date not null,
  used integer not null default 0 check (used >= 0),
  primary key (user_id, metric, period_start)
);

-- ─── Jeu responsable ─────────────────────────────────────────────────
create table public.responsible_gaming (
  user_id uuid primary key references auth.users (id) on delete cascade,
  self_excluded_until timestamptz,
  daily_session_limit_minutes integer check (daily_session_limit_minutes is null or daily_session_limit_minutes between 15 and 1440),
  reality_check_minutes integer check (reality_check_minutes is null or reality_check_minutes between 15 and 240),
  updated_at timestamptz not null default now()
);

-- Une auto-exclusion active ne peut être ni levée ni raccourcie par l'utilisateur.
create or replace function public.guard_self_exclusion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.self_excluded_until is not null
     and old.self_excluded_until > now()
     and (new.self_excluded_until is null or new.self_excluded_until < old.self_excluded_until) then
    raise exception 'Auto-exclusion active jusqu''au % : elle ne peut pas être levée ou raccourcie.', old.self_excluded_until
      using errcode = 'P0001';
  end if;
  if new.self_excluded_until is not null and new.self_excluded_until > now() + interval '5 years' then
    raise exception 'Durée d''auto-exclusion maximale : 5 ans.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger responsible_gaming_guard before update on public.responsible_gaming
  for each row execute function public.guard_self_exclusion();
create trigger responsible_gaming_updated_at before update on public.responsible_gaming
  for each row execute function public.set_updated_at();

-- ─── Journal d'audit ─────────────────────────────────────────────────
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null,
  entity_type text,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id);

-- ═══ Fonctions d'autorisation ════════════════════════════════════════

-- Interne : non exécutable par les clients (évite de sonder le rôle d'autrui)
create or replace function public._has_role(_user_id uuid, _role public.staff_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role);
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public._has_role((select auth.uid()), 'admin');
$$;

create or replace function public._plan_of(_user_id uuid)
returns public.plan_tier
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.plan_id
       from public.subscriptions s
      where s.user_id = _user_id
        and s.status in ('active', 'trialing', 'past_due')
        and (s.current_period_end is null or s.current_period_end > now())
      order by s.created_at desc
      limit 1),
    'free'::public.plan_tier);
$$;

create or replace function public.current_plan()
returns public.plan_tier
language sql
stable
security definer
set search_path = ''
as $$
  select public._plan_of((select auth.uid()));
$$;

create or replace function public.plan_at_least(_tier public.plan_tier)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin()
      or (select rank from public.plans where id = public._plan_of((select auth.uid())))
         >= (select rank from public.plans where id = _tier);
$$;

create or replace function public.is_self_excluded()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.responsible_gaming
     where user_id = (select auth.uid()) and self_excluded_until > now());
$$;

-- Consomme une unité de quota journalier (UTC). Atomique et sans dépassement possible.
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
  if public.is_self_excluded() then
    return jsonb_build_object('allowed', false, 'reason', 'self_excluded');
  end if;

  select (p.quotas ->> _metric)::integer into _limit
    from public.plans p where p.id = public._plan_of(_uid);

  if _limit is null then
    raise exception 'Quota inconnu : %', _metric using errcode = '22023';
  end if;

  if public._has_role(_uid, 'admin') then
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

-- Vue d'ensemble du compte courant en un seul appel
create or replace function public.get_my_account()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select auth.uid()) is null then null else jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid())),
    'plan', (select to_jsonb(pl) - 'updated_at' from public.plans pl where pl.id = public._plan_of((select auth.uid()))),
    'staff_roles', coalesce((select jsonb_agg(r.role) from public.user_roles r where r.user_id = (select auth.uid())), '[]'::jsonb),
    'usage_today', coalesce((select jsonb_object_agg(u.metric, u.used) from public.usage_counters u
                              where u.user_id = (select auth.uid()) and u.period_start = (now() at time zone 'utc')::date), '{}'::jsonb),
    'responsible_gaming', (select to_jsonb(g) from public.responsible_gaming g where g.user_id = (select auth.uid()))
  ) end;
$$;

-- ─── Administration : rôles et offres (journalisés) ──────────────────
create or replace function public.admin_set_staff_role(_target uuid, _role public.staff_role, _grant boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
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
  if not public.is_admin() then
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

-- ─── Création automatique du compte à l'inscription ──────────────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, display_name, age_confirmed_at, terms_accepted_at)
  values (
    new.id,
    left(coalesce(nullif(trim(_meta ->> 'full_name'), ''), split_part(coalesce(new.email, 'utilisateur'), '@', 1)), 80),
    case when coalesce(_meta ->> 'age_confirmed', '') = 'true' then now() end,
    case when coalesce(_meta ->> 'terms_accepted', '') = 'true' then now() end
  );
  insert into public.subscriptions (user_id, plan_id, provider) values (new.id, 'free', 'signup');
  insert into public.responsible_gaming (user_id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ═══ Row Level Security ══════════════════════════════════════════════
alter table public.plans enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.usage_counters enable row level security;
alter table public.responsible_gaming enable row level security;
alter table public.audit_logs enable row level security;

-- Offres : consultables par tous (page tarifs), modifiables par un admin
create policy "plans_select_all" on public.plans for select to anon, authenticated using (active or public.is_admin());
create policy "plans_update_admin" on public.plans for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Profils : chacun le sien ; les admins lisent tout
create policy "profiles_select_own_or_admin" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_admin());
create policy "profiles_update_own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Rôles, abonnements, quotas : lecture du sien ; écritures via fonctions uniquement
create policy "user_roles_select_own_or_admin" on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
create policy "subscriptions_select_own_or_admin" on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
create policy "usage_select_own_or_admin" on public.usage_counters for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- Jeu responsable : chacun gère le sien (le trigger protège l'auto-exclusion)
create policy "rg_select_own" on public.responsible_gaming for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
create policy "rg_update_own" on public.responsible_gaming for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Audit : lecture admin uniquement, aucune écriture directe
create policy "audit_select_admin" on public.audit_logs for select to authenticated using (public.is_admin());

-- ═══ Droits d'exécution ══════════════════════════════════════════════
revoke execute on function public._has_role(uuid, public.staff_role) from public, anon, authenticated;
revoke execute on function public._plan_of(uuid) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.consume_quota(text, integer) from public, anon;
revoke execute on function public.admin_set_staff_role(uuid, public.staff_role, boolean) from public, anon;
revoke execute on function public.admin_set_plan(uuid, public.plan_tier, timestamptz) from public, anon;
revoke execute on function public.get_my_account() from public, anon;
grant execute on function public.consume_quota(text, integer) to authenticated;
grant execute on function public.admin_set_staff_role(uuid, public.staff_role, boolean) to authenticated;
grant execute on function public.admin_set_plan(uuid, public.plan_tier, timestamptz) to authenticated;
grant execute on function public.get_my_account() to authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.current_plan() to authenticated;
grant execute on function public.plan_at_least(public.plan_tier) to anon, authenticated;
grant execute on function public.is_self_excluded() to authenticated;

-- Supabase accorde par défaut tous les droits sur les nouvelles tables : on repart de zéro
revoke all on public.plans, public.profiles, public.user_roles, public.subscriptions,
  public.usage_counters, public.responsible_gaming, public.audit_logs from anon, authenticated;

grant select on public.plans to anon, authenticated;
grant update (name, description, monthly_price_xof, quotas, features, active) on public.plans to authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, country, timezone, locale, notification_prefs, age_confirmed_at, terms_accepted_at)
  on public.profiles to authenticated;
grant select on public.user_roles, public.subscriptions, public.usage_counters, public.audit_logs to authenticated;
grant select on public.responsible_gaming to authenticated;
grant update (self_excluded_until, daily_session_limit_minutes, reality_check_minutes)
  on public.responsible_gaming to authenticated;
