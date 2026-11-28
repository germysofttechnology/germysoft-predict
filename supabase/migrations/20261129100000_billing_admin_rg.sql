-- ═══════════════════════════════════════════════════════════════════════
-- Phase 10 : administration complète, monétisation, jeu responsable,
--            informations légales
--
-- Principes :
--   • Le paiement n'est jamais présumé : seule une vérification auprès du
--     prestataire (montant et devise identiques à la commande) accorde une
--     période d'abonnement. Le traitement est idempotent.
--   • Prépayé, sans prélèvement automatique : un « mois » vaut 30 jours.
--   • Aucun paiement pendant une auto-exclusion ou une suspension.
--   • Une limite de jeu responsable se resserre immédiatement et ne
--     s'assouplit qu'après un délai de réflexion.
--   • Les reçus sont numérotés et immuables.
-- ═══════════════════════════════════════════════════════════════════════

-- ─── 1. Prestataires de paiement ───────────────────────────────────────
alter table public.provider_status drop constraint provider_status_kind_check;
alter table public.provider_status add constraint provider_status_kind_check
  check (kind in ('ai', 'sports_data', 'odds', 'engine', 'email', 'payment'));

insert into public.provider_status (id, kind, name, role, message) values
  ('cinetpay', 'payment', 'CinetPay', 'Paiement en ligne : Wave, Orange Money, MTN MoMo et Moov Money',
   'Ajoutez CINETPAY_API_KEY, CINETPAY_SITE_ID et CINETPAY_SECRET_KEY dans Supabase Secrets, puis lancez un test de connexion.'),
  ('paystack', 'payment', 'Paystack', 'Paiement en ligne : Wave, Orange Money, MTN MoMo et carte bancaire',
   'Ajoutez PAYSTACK_SECRET_KEY dans Supabase Secrets, puis lancez un test de connexion.')
on conflict (id) do nothing;

-- Test de connexion d'un prestataire de paiement (Edge Function « payments »)
create or replace function public.payment_record_health(_provider text, _ok boolean, _latency_ms integer, _message text, _missing boolean default false)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.provider_status
     set state = case when _ok then 'connected'::public.provider_state
                      when _missing then 'missing_config'::public.provider_state
                      else 'error'::public.provider_state end,
         last_checked_at = case when _missing then last_checked_at else now() end,
         last_latency_ms = _latency_ms,
         last_error = case when _ok then null else left(_message, 500) end,
         message = left(_message, 500)
   where id = _provider and kind = 'payment';
$$;

-- ─── 2. Validation des paramètres : types texte, liste et énumération ───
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
  e jsonb;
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
    elsif s ->> 'type' = 'text' then
      if jsonb_typeof(v) = 'null' then
        continue;
      end if;
      if jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') > coalesce((s ->> 'max')::int, 200) then
        raise exception '% : texte de % caractères au plus.', s ->> 'label', coalesce((s ->> 'max')::int, 200) using errcode = '22023';
      end if;
    elsif s ->> 'type' = 'enum' then
      if jsonb_typeof(v) = 'null' then
        continue;
      end if;
      if jsonb_typeof(v) <> 'string' or not ((s -> 'values') ? (v #>> '{}')) then
        raise exception '% : valeur autorisée parmi %.', s ->> 'label', (select string_agg(x, ', ') from jsonb_array_elements_text(s -> 'values') x)
          using errcode = '22023';
      end if;
    elsif s ->> 'type' = 'intlist' then
      if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) < 1 or jsonb_array_length(v) > 6 then
        raise exception '% : liste de 1 à 6 valeurs attendue.', s ->> 'label' using errcode = '22023';
      end if;
      for e in select * from jsonb_array_elements(v) loop
        if jsonb_typeof(e) <> 'number' or (e #>> '{}')::numeric <> trunc((e #>> '{}')::numeric)
           or (e #>> '{}')::numeric < (s ->> 'min')::numeric or (e #>> '{}')::numeric > (s ->> 'max')::numeric then
          raise exception '% : nombres entiers entre % et %.', s ->> 'label', s ->> 'min', s ->> 'max' using errcode = '22023';
        end if;
      end loop;
      if (select count(distinct x) from jsonb_array_elements_text(v) x) <> jsonb_array_length(v) then
        raise exception '% : valeurs en double.', s ->> 'label' using errcode = '22023';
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

-- ─── 3. Paramètres : facturation, identité légale, jeu responsable ─────
insert into public.app_settings (key, value) values
  ('billing', '{"provider": null, "durations": [1, 3, 12], "reminderDays": 3, "pendingHours": 24}'),
  ('legal', '{"companyName": "GermySoft-Technology", "legalForm": null, "capital": null, "rccm": null, "taxId": null,
              "address": null, "city": "Abidjan, Côte d''Ivoire", "phone": null, "email": null, "director": null,
              "host": null, "dataProtection": null}'),
  ('responsible_gaming', '{"coolingOffHours": 24, "helpText": null}')
on conflict (key) do nothing;

create or replace function public.admin_set_billing_settings(_settings jsonb)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.save_settings('billing', _settings, '{
    "provider": {"type": "enum", "values": ["cinetpay", "paystack"], "label": "Prestataire de paiement"},
    "durations": {"type": "intlist", "min": 1, "max": 24, "label": "Durées proposées (mois)"},
    "reminderDays": {"min": 1, "max": 14, "int": true, "label": "Rappel avant échéance (jours)"},
    "pendingHours": {"min": 1, "max": 72, "int": true, "label": "Expiration d''une commande non payée (heures)"}
  }'::jsonb, 'settings.billing');
$$;

create or replace function public.admin_set_legal_settings(_settings jsonb)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.save_settings('legal', _settings, '{
    "companyName": {"type": "text", "max": 120, "label": "Raison sociale"},
    "legalForm": {"type": "text", "max": 80, "label": "Forme juridique"},
    "capital": {"type": "text", "max": 80, "label": "Capital social"},
    "rccm": {"type": "text", "max": 80, "label": "RCCM"},
    "taxId": {"type": "text", "max": 80, "label": "Compte contribuable (NCC)"},
    "address": {"type": "text", "max": 300, "label": "Adresse du siège"},
    "city": {"type": "text", "max": 120, "label": "Ville et pays"},
    "phone": {"type": "text", "max": 40, "label": "Téléphone"},
    "email": {"type": "text", "max": 120, "label": "E-mail de contact"},
    "director": {"type": "text", "max": 120, "label": "Directeur de la publication"},
    "host": {"type": "text", "max": 300, "label": "Hébergeur"},
    "dataProtection": {"type": "text", "max": 300, "label": "Déclaration ou autorisation ARTCI"}
  }'::jsonb, 'settings.legal');
$$;

create or replace function public.admin_set_rg_settings(_settings jsonb)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.save_settings('responsible_gaming', _settings, '{
    "coolingOffHours": {"min": 24, "max": 168, "int": true, "label": "Délai de réflexion avant d''assouplir une limite (heures)"},
    "helpText": {"type": "text", "max": 1000, "label": "Ressources d''aide affichées aux utilisateurs"}
  }'::jsonb, 'settings.responsible_gaming');
$$;

-- Lecture publique (visiteurs compris) : identité légale, aide, disponibilité du paiement
create or replace function public.get_public_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'legal', coalesce((select value from public.app_settings where key = 'legal'), '{}'::jsonb),
    'responsibleGaming', jsonb_build_object(
      'helpText', (select value -> 'helpText' from public.app_settings where key = 'responsible_gaming'),
      'coolingOffHours', coalesce((select (value ->> 'coolingOffHours')::int from public.app_settings where key = 'responsible_gaming'), 24)),
    'billing', coalesce((
      select jsonb_build_object(
               'available', coalesce(ps.state = 'connected', false),
               'provider', case when ps.state = 'connected' then ps.id end,
               'providerName', case when ps.state = 'connected' then ps.name end,
               'durations', coalesce(b.value -> 'durations', '[1, 3, 12]'::jsonb))
        from public.app_settings b
        left join public.provider_status ps on ps.id = b.value ->> 'provider' and ps.kind = 'payment'
       where b.key = 'billing'), jsonb_build_object('available', false, 'durations', '[1, 3, 12]'::jsonb))
  );
$$;

create or replace function private.billing_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select '{"provider": null, "durations": [1, 3, 12], "reminderDays": 3, "pendingHours": 24}'::jsonb
         || coalesce((select value from public.app_settings where key = 'billing'), '{}'::jsonb);
$$;

-- ─── 4. Offres : prix et quotas modifiables uniquement par fonction ────
alter table public.plans add constraint plans_price_rules check (
  monthly_price_xof is null
  or (monthly_price_xof % 5 = 0 and case when id = 'free' then monthly_price_xof = 0 else monthly_price_xof >= 100 end)
);
drop policy if exists "plans_update_admin" on public.plans;
revoke update (active, description, features, monthly_price_xof, name, quotas) on public.plans from authenticated;
revoke update on public.plans from authenticated, anon;

create or replace function public.admin_update_plan(_plan public.plan_tier, _patch jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _row public.plans;
  _k text;
  _v jsonb;
  _q jsonb := '{}'::jsonb;
  _bounds jsonb := '{
    "ai_analyses_per_day": [0, 10000], "combinations_per_day": [0, 100000], "simulations_per_day": [0, 100000],
    "simulation_max_iterations": [1000, 100000], "favorites_max": [1, 10000]
  }'::jsonb;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if _patch is null or jsonb_typeof(_patch) <> 'object' or _patch = '{}'::jsonb then
    raise exception 'Modification invalide.' using errcode = '22023';
  end if;
  for _k in select jsonb_object_keys(_patch) loop
    if _k not in ('monthly_price_xof', 'active', 'description', 'features', 'quotas') then
      raise exception 'Champ non modifiable : %.', _k using errcode = '22023';
    end if;
  end loop;
  select * into _row from public.plans where id = _plan for update;
  if not found then
    raise exception 'Offre inconnue.' using errcode = '22023';
  end if;

  if _patch ? 'monthly_price_xof' then
    _v := _patch -> 'monthly_price_xof';
    if jsonb_typeof(_v) = 'null' then
      _row.monthly_price_xof := null;
    elsif jsonb_typeof(_v) <> 'number' or (_v #>> '{}')::numeric <> trunc((_v #>> '{}')::numeric) then
      raise exception 'Prix : nombre entier de FCFA attendu.' using errcode = '22023';
    else
      _row.monthly_price_xof := (_v #>> '{}')::int;
    end if;
    if _plan = 'free' and coalesce(_row.monthly_price_xof, 0) <> 0 then
      raise exception 'L''offre Free reste gratuite.' using errcode = '22023';
    end if;
    if _plan <> 'free' and _row.monthly_price_xof is not null and (_row.monthly_price_xof < 100 or _row.monthly_price_xof % 5 <> 0) then
      raise exception 'Prix : au moins 100 FCFA et multiple de 5 (exigence des opérateurs de paiement).' using errcode = '22023';
    end if;
  end if;

  if _patch ? 'active' then
    if jsonb_typeof(_patch -> 'active') <> 'boolean' then
      raise exception 'Disponibilité : oui / non attendu.' using errcode = '22023';
    end if;
    if _plan = 'free' and not (_patch ->> 'active')::boolean then
      raise exception 'L''offre Free ne peut pas être retirée.' using errcode = '22023';
    end if;
    _row.active := (_patch ->> 'active')::boolean;
  end if;

  if _patch ? 'description' then
    if jsonb_typeof(_patch -> 'description') <> 'string' or char_length(trim(_patch ->> 'description')) not between 1 and 300 then
      raise exception 'Description : 1 à 300 caractères.' using errcode = '22023';
    end if;
    _row.description := trim(_patch ->> 'description');
  end if;

  if _patch ? 'features' then
    _v := _patch -> 'features';
    if jsonb_typeof(_v) <> 'array' or jsonb_array_length(_v) > 12
       or exists (select 1 from jsonb_array_elements(_v) e
                   where jsonb_typeof(e) <> 'string' or char_length(trim(e #>> '{}')) not between 1 and 120) then
      raise exception 'Fonctionnalités : 12 lignes au plus, de 1 à 120 caractères chacune.' using errcode = '22023';
    end if;
    _row.features := (select coalesce(jsonb_agg(trim(e #>> '{}')), '[]'::jsonb) from jsonb_array_elements(_v) e);
  end if;

  if _patch ? 'quotas' then
    _v := _patch -> 'quotas';
    if jsonb_typeof(_v) <> 'object' then
      raise exception 'Quotas : objet attendu.' using errcode = '22023';
    end if;
    for _k in select jsonb_object_keys(_v) loop
      if not (_bounds ? _k) then
        raise exception 'Quota inconnu : %.', _k using errcode = '22023';
      end if;
    end loop;
    for _k in select jsonb_object_keys(_bounds) loop
      if not (_v ? _k) then
        raise exception 'Quota manquant : %.', _k using errcode = '22023';
      end if;
      if jsonb_typeof(_v -> _k) <> 'number' or (_v ->> _k)::numeric <> trunc((_v ->> _k)::numeric)
         or (_v ->> _k)::numeric < (_bounds -> _k ->> 0)::numeric or (_v ->> _k)::numeric > (_bounds -> _k ->> 1)::numeric then
        raise exception 'Quota % : nombre entier entre % et %.', _k, _bounds -> _k ->> 0, _bounds -> _k ->> 1 using errcode = '22023';
      end if;
      _q := _q || jsonb_build_object(_k, (_v ->> _k)::int);
    end loop;
    _row.quotas := _q;
  end if;

  update public.plans
     set monthly_price_xof = _row.monthly_price_xof, active = _row.active, description = _row.description,
         features = _row.features, quotas = _row.quotas
   where id = _plan;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'plan.update', 'plan', _plan::text, _patch);
  return (select to_jsonb(p) from public.plans p where p.id = _plan);
end;
$$;

-- ─── 5. Suspension de compte (blocage réel de la connexion) ────────────
alter table public.profiles
  add column suspended_at timestamptz,
  add column suspended_reason text check (suspended_reason is null or char_length(suspended_reason) <= 300);

create or replace function private.is_suspended(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from public.profiles where id = _uid and suspended_at is not null); $$;

create or replace function public.admin_set_suspension(_target uuid, _suspend boolean, _reason text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if _target = (select auth.uid()) then
    raise exception 'Vous ne pouvez pas suspendre votre propre compte.' using errcode = '22023';
  end if;
  if _suspend and private._has_role(_target, 'admin') then
    raise exception 'Retirez d''abord le rôle administrateur de ce compte.' using errcode = '22023';
  end if;
  if _suspend and nullif(trim(coalesce(_reason, '')), '') is null then
    raise exception 'Indiquez le motif de la suspension.' using errcode = '22023';
  end if;
  update public.profiles
     set suspended_at = case when _suspend then now() end,
         suspended_reason = case when _suspend then left(trim(_reason), 300) end
   where id = _target;
  if not found then
    raise exception 'Compte introuvable.' using errcode = '22023';
  end if;
  -- Blocage par Supabase Auth : plus de connexion ni de renouvellement de session
  update auth.users set banned_until = case when _suspend then now() + interval '100 years' end where id = _target;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), case when _suspend then 'user.suspend' else 'user.reactivate' end, 'user', _target::text,
          case when _suspend then jsonb_build_object('reason', left(trim(_reason), 300)) else '{}'::jsonb end);
end;
$$;

-- ─── 6. Jeu responsable : délai de réflexion et temps mesuré par le serveur
alter table public.responsible_gaming
  add column pending_daily_limit_minutes integer
    check (pending_daily_limit_minutes is null or pending_daily_limit_minutes between 15 and 1440),
  add column pending_effective_at timestamptz;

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
  -- Hors des fonctions prévues (rg_set_limits, rg_apply_due), une limite ne peut que se resserrer
  if coalesce(current_setting('gsp.rg_apply', true), '') <> 'on' then
    if new.pending_daily_limit_minutes is distinct from old.pending_daily_limit_minutes
       or new.pending_effective_at is distinct from old.pending_effective_at then
      raise exception 'Modification réservée à la fonction rg_set_limits.' using errcode = '42501';
    end if;
    if old.daily_session_limit_minutes is not null
       and (new.daily_session_limit_minutes is null or new.daily_session_limit_minutes > old.daily_session_limit_minutes) then
      raise exception 'Une limite ne s''assouplit qu''après un délai de réflexion : utilisez rg_set_limits.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create table public.usage_minutes (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  minutes integer not null default 0 check (minutes >= 0),
  last_beat_at timestamptz,
  primary key (user_id, day)
);
alter table public.usage_minutes enable row level security;
create policy "usage_minutes_select_own" on public.usage_minutes for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
revoke insert, update, delete on public.usage_minutes from anon, authenticated;
revoke all on public.usage_minutes from anon;

create or replace function private.rg_apply_due(_uid uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _n integer;
begin
  perform set_config('gsp.rg_apply', 'on', true);
  update public.responsible_gaming
     set daily_session_limit_minutes = pending_daily_limit_minutes,
         pending_daily_limit_minutes = null,
         pending_effective_at = null
   where pending_effective_at is not null and pending_effective_at <= now()
     and (_uid is null or user_id = _uid);
  get diagnostics _n = row_count;
  perform set_config('gsp.rg_apply', 'off', true);
  return _n;
end;
$$;

create or replace function public.rg_set_limits(_reality integer, _daily integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _uid uuid := (select auth.uid());
  _old integer;
  _cool integer := coalesce((select (value ->> 'coolingOffHours')::int from public.app_settings where key = 'responsible_gaming'), 24);
begin
  if _uid is null then
    raise exception 'Authentification requise.' using errcode = '28000';
  end if;
  if _reality is not null and _reality not between 15 and 240 then
    raise exception 'Rappel du temps passé : entre 15 et 240 minutes.' using errcode = '22023';
  end if;
  if _daily is not null and _daily not between 15 and 1440 then
    raise exception 'Limite quotidienne : entre 15 minutes et 24 heures.' using errcode = '22023';
  end if;
  perform private.rg_apply_due(_uid);
  insert into public.responsible_gaming (user_id) values (_uid) on conflict (user_id) do nothing;
  select daily_session_limit_minutes into _old from public.responsible_gaming where user_id = _uid for update;

  perform set_config('gsp.rg_apply', 'on', true);
  if _daily is not distinct from _old then
    update public.responsible_gaming set reality_check_minutes = _reality, pending_daily_limit_minutes = null, pending_effective_at = null
     where user_id = _uid;
  elsif _old is null or (_daily is not null and _daily < _old) then
    -- Limite ajoutée ou resserrée : effet immédiat
    update public.responsible_gaming
       set reality_check_minutes = _reality, daily_session_limit_minutes = _daily,
           pending_daily_limit_minutes = null, pending_effective_at = null
     where user_id = _uid;
  else
    -- Limite relevée ou retirée : effet après le délai de réflexion
    update public.responsible_gaming
       set reality_check_minutes = _reality, pending_daily_limit_minutes = _daily,
           pending_effective_at = now() + make_interval(hours => _cool)
     where user_id = _uid;
  end if;
  perform set_config('gsp.rg_apply', 'off', true);
  return (select to_jsonb(g) from public.responsible_gaming g where g.user_id = _uid);
end;
$$;

create or replace function public.rg_cancel_pending()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _uid uuid := (select auth.uid());
begin
  if _uid is null then
    raise exception 'Authentification requise.' using errcode = '28000';
  end if;
  perform set_config('gsp.rg_apply', 'on', true);
  update public.responsible_gaming set pending_daily_limit_minutes = null, pending_effective_at = null where user_id = _uid;
  perform set_config('gsp.rg_apply', 'off', true);
  return (select to_jsonb(g) from public.responsible_gaming g where g.user_id = _uid);
end;
$$;

-- Une minute d'utilisation par appel, au plus une fois toutes les 50 secondes (plusieurs onglets ou appareils)
create or replace function public.rg_heartbeat()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _uid uuid := (select auth.uid());
  _day date := (now() at time zone 'utc')::date;
  _m integer;
  _limit integer;
  _reality integer;
begin
  if _uid is null then
    raise exception 'Authentification requise.' using errcode = '28000';
  end if;
  perform private.rg_apply_due(_uid);
  insert into public.usage_minutes (user_id, day, minutes, last_beat_at) values (_uid, _day, 1, now())
  on conflict (user_id, day) do update
     set minutes = public.usage_minutes.minutes + 1, last_beat_at = now()
   where public.usage_minutes.last_beat_at is null or public.usage_minutes.last_beat_at < now() - interval '50 seconds';
  select minutes into _m from public.usage_minutes where user_id = _uid and day = _day;
  select daily_session_limit_minutes, reality_check_minutes into _limit, _reality from public.responsible_gaming where user_id = _uid;
  return jsonb_build_object('minutes', coalesce(_m, 0), 'limit', _limit, 'reality', _reality,
                            'reached', _limit is not null and coalesce(_m, 0) >= _limit);
end;
$$;

create or replace function private.daily_limit_reached(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.responsible_gaming g
      join public.usage_minutes u on u.user_id = g.user_id and u.day = (now() at time zone 'utc')::date
     where g.user_id = _uid and g.daily_session_limit_minutes is not null and u.minutes >= g.daily_session_limit_minutes);
$$;

-- Quotas : refus pendant une suspension ou une fois la limite quotidienne atteinte
create or replace function private.consume_quota_for(_uid uuid, _metric text, _amount integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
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
  if exists (select 1 from public.responsible_gaming g where g.user_id = _uid and g.self_excluded_until > now()) then
    return jsonb_build_object('allowed', false, 'reason', 'self_excluded');
  end if;
  if private.is_suspended(_uid) then
    return jsonb_build_object('allowed', false, 'reason', 'suspended');
  end if;
  if private.daily_limit_reached(_uid) then
    return jsonb_build_object('allowed', false, 'reason', 'daily_limit');
  end if;

  select (p.quotas ->> _metric)::integer into _limit
    from public.plans p where p.id = private._plan_of(_uid);
  if _limit is null then
    raise exception 'Quota inconnu : %', _metric using errcode = '22023';
  end if;
  if private._has_role(_uid, 'admin') then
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

-- ─── 7. Commandes, événements de paiement et reçus ─────────────────────
create table public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique check (reference ~ '^GSP[A-Z0-9]{17}$'),
  user_id uuid references auth.users (id) on delete set null,
  plan_id public.plan_tier not null references public.plans (id),
  months smallint not null check (months between 1 and 24),
  unit_price_xof integer not null check (unit_price_xof >= 100),
  amount_xof integer not null check (amount_xof > 0 and amount_xof % 5 = 0),
  currency text not null default 'XOF' check (currency = 'XOF'),
  provider text not null check (provider in ('cinetpay', 'paystack')),
  status text not null default 'created'
    check (status in ('created', 'pending', 'paid', 'failed', 'cancelled', 'expired', 'refunded')),
  checkout_url text,
  provider_tx text,
  payment_method text,
  failure_reason text,
  quote jsonb not null default '{}'::jsonb,
  period_start timestamptz,
  period_end timestamptz,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  buyer_email text,
  buyer_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_checked_at timestamptz,
  paid_at timestamptz,
  refunded_at timestamptz,
  refund_note text check (refund_note is null or char_length(refund_note) <= 300)
);
create index payment_orders_user_idx on public.payment_orders (user_id, created_at desc);
create index payment_orders_status_idx on public.payment_orders (status, created_at) where status in ('created', 'pending');
create index payment_orders_paid_idx on public.payment_orders (paid_at) where paid_at is not null;
create index payment_orders_plan_idx on public.payment_orders (plan_id);
create index payment_orders_subscription_idx on public.payment_orders (subscription_id);
create trigger payment_orders_updated_at before update on public.payment_orders
  for each row execute function public.set_updated_at();

create table public.payment_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.payment_orders (id) on delete cascade,
  source text not null check (source in ('checkout', 'webhook', 'confirm', 'reconcile', 'admin')),
  outcome text not null,
  amount_xof integer,
  currency text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index payment_events_order_idx on public.payment_events (order_id, created_at desc);

create table public.receipt_counters (
  year integer primary key,
  last_number integer not null default 0
);

create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  order_id uuid not null unique references public.payment_orders (id) on delete restrict,
  user_id uuid references auth.users (id) on delete set null,
  issued_at timestamptz not null default now(),
  seller jsonb not null,
  buyer jsonb not null,
  lines jsonb not null,
  total_xof integer not null check (total_xof > 0),
  currency text not null default 'XOF',
  provider text not null,
  payment_method text,
  provider_tx text
);
create index receipts_user_idx on public.receipts (user_id, issued_at desc);

-- Les reçus ne se modifient ni ne se suppriment (rattachement à un compte supprimé excepté)
create or replace function private.guard_receipt()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Un reçu ne peut pas être supprimé.' using errcode = '42501';
  end if;
  if (to_jsonb(new) - 'user_id') <> (to_jsonb(old) - 'user_id') or new.user_id is not null and new.user_id is distinct from old.user_id then
    raise exception 'Un reçu ne peut pas être modifié.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger receipts_guard before update or delete on public.receipts
  for each row execute function private.guard_receipt();

alter table public.payment_orders enable row level security;
alter table public.payment_events enable row level security;
alter table public.receipt_counters enable row level security;
alter table public.receipts enable row level security;
create policy "payment_orders_select_own_or_admin" on public.payment_orders for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy "payment_events_select_admin" on public.payment_events for select to authenticated
  using ((select private.is_admin()));
create policy "receipts_select_own_or_admin" on public.receipts for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
revoke all on public.payment_orders, public.payment_events, public.receipt_counters, public.receipts from anon;
revoke insert, update, delete on public.payment_orders, public.payment_events, public.receipt_counters, public.receipts from authenticated;
revoke select on public.receipt_counters from authenticated;

-- ─── 8. Devis : même calcul pour l'affichage et pour l'attribution ─────
-- Mode new : nouvelle période à partir de maintenant.
-- Mode extend : même offre, la période s'ajoute à l'échéance actuelle.
-- Mode upgrade : offre supérieure, les jours restants sont convertis au prorata des prix mensuels.
create or replace function private.billing_quote(_uid uuid, _plan public.plan_tier, _months integer, _at timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  _p public.plans;
  _cur record;
  _cur_price integer;
  _durations jsonb := private.billing_settings() -> 'durations';
  _days integer;
  _credit integer := 0;
  _start timestamptz;
  _end timestamptz;
  _mode text;
  _remaining numeric;
begin
  select * into _p from public.plans where id = _plan;
  if not found or _plan = 'free' then
    return jsonb_build_object('ok', false, 'reason', 'plan', 'message', 'Offre non disponible à l''achat.');
  end if;
  if not _p.active then
    return jsonb_build_object('ok', false, 'reason', 'plan', 'message', 'Cette offre n''est plus proposée.');
  end if;
  if _p.monthly_price_xof is null then
    return jsonb_build_object('ok', false, 'reason', 'price', 'message', 'Le prix de cette offre n''est pas encore fixé.');
  end if;
  if _months is null or not (_durations @> to_jsonb(_months)) then
    return jsonb_build_object('ok', false, 'reason', 'duration', 'message',
      'Durée non proposée. Choix possibles : ' || (select string_agg(x || ' mois', ', ') from jsonb_array_elements_text(_durations) x) || '.');
  end if;
  if exists (select 1 from public.responsible_gaming where user_id = _uid and self_excluded_until > _at) then
    return jsonb_build_object('ok', false, 'reason', 'self_excluded', 'message', 'Aucun achat n''est possible pendant une auto-exclusion.');
  end if;
  if private.is_suspended(_uid) then
    return jsonb_build_object('ok', false, 'reason', 'suspended', 'message', 'Compte suspendu : aucun achat n''est possible.');
  end if;

  select s.plan_id, s.current_period_end, pl.rank, pl.monthly_price_xof as price
    into _cur
    from public.subscriptions s join public.plans pl on pl.id = s.plan_id
   where s.user_id = _uid and s.status in ('active', 'trialing', 'past_due')
     and (s.current_period_end is null or s.current_period_end > _at)
     and s.plan_id <> 'free'
   order by s.created_at desc limit 1;

  _days := _months * 30;
  if _cur.plan_id is null then
    _mode := 'new';
    _start := _at;
    _end := _at + make_interval(days => _days);
  elsif _cur.current_period_end is null then
    return jsonb_build_object('ok', false, 'reason', 'unlimited', 'message',
      'Votre offre actuelle a été attribuée sans échéance par un administrateur : contactez-le pour la modifier.');
  elsif _cur.plan_id = _plan then
    _mode := 'extend';
    _start := _cur.current_period_end;
    _end := _cur.current_period_end + make_interval(days => _days);
  elsif _cur.rank > _p.rank then
    return jsonb_build_object('ok', false, 'reason', 'downgrade', 'current_plan', _cur.plan_id, 'current_end', _cur.current_period_end,
      'message', 'Vous pourrez choisir une offre inférieure à l''échéance de votre offre actuelle.');
  else
    _mode := 'upgrade';
    _cur_price := coalesce(_cur.price, 0);
    _remaining := extract(epoch from (_cur.current_period_end - _at)) / 86400.0;
    _credit := floor(_remaining * _cur_price / _p.monthly_price_xof)::int;
    _start := _at;
    _end := _at + make_interval(days => _days + _credit);
  end if;

  return jsonb_build_object(
    'ok', true, 'mode', _mode, 'plan', _plan, 'plan_name', _p.name, 'months', _months, 'days', _days,
    'unit_price_xof', _p.monthly_price_xof, 'amount_xof', _p.monthly_price_xof * _months, 'currency', 'XOF',
    'credit_days', _credit, 'current_plan', _cur.plan_id, 'current_end', _cur.current_period_end,
    'period_start', _start, 'period_end', _end);
end;
$$;

create or replace function public.payment_quote(_plan public.plan_tier, _months integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Authentification requise.' using errcode = '28000';
  end if;
  return private.billing_quote((select auth.uid()), _plan, _months);
end;
$$;

-- ─── 9. Création d'une commande (Edge Function, rôle service) ──────────
create or replace function public.payment_begin(_user uuid, _plan public.plan_tier, _months integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _settings jsonb := private.billing_settings();
  _provider text := _settings ->> 'provider';
  _quote jsonb;
  _order public.payment_orders;
  _email text;
  _name text;
begin
  if _provider is null then
    return jsonb_build_object('ok', false, 'reason', 'no_provider', 'message', 'Le paiement en ligne n''est pas encore activé.');
  end if;
  if not exists (select 1 from public.provider_status where id = _provider and kind = 'payment' and state = 'connected') then
    return jsonb_build_object('ok', false, 'reason', 'provider_unavailable',
      'message', 'Le paiement en ligne est momentanément indisponible. Réessayez plus tard.');
  end if;
  _quote := private.billing_quote(_user, _plan, _months);
  if not (_quote ->> 'ok')::boolean then
    return _quote;
  end if;
  if (select count(*) from public.payment_orders
       where user_id = _user and created_at > now() - interval '1 hour') >= 6 then
    return jsonb_build_object('ok', false, 'reason', 'too_many', 'message', 'Trop de tentatives de paiement en une heure. Réessayez plus tard.');
  end if;
  select coalesce(p.email, u.email), p.display_name into _email, _name
    from auth.users u left join public.profiles p on p.id = u.id where u.id = _user;
  if _email is null then
    return jsonb_build_object('ok', false, 'reason', 'email', 'message', 'Une adresse e-mail est nécessaire pour payer.');
  end if;

  insert into public.payment_orders (reference, user_id, plan_id, months, unit_price_xof, amount_xof, provider, quote, buyer_email, buyer_name)
  values ('GSP' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 17)), _user, _plan, _months,
          (_quote ->> 'unit_price_xof')::int, (_quote ->> 'amount_xof')::int, _provider, _quote, _email, _name)
  returning * into _order;
  return jsonb_build_object('ok', true, 'order', to_jsonb(_order), 'quote', _quote);
end;
$$;

create or replace function public.payment_set_checkout(_order uuid, _ok boolean, _checkout_url text, _provider_tx text, _error text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.payment_orders
     set status = case when _ok then 'pending' else 'failed' end,
         checkout_url = case when _ok then _checkout_url end,
         provider_tx = coalesce(_provider_tx, provider_tx),
         failure_reason = case when _ok then null else left(_error, 300) end
   where id = _order and status = 'created';
  insert into public.payment_events (order_id, source, outcome, detail)
  values (_order, 'checkout', case when _ok then 'pending' else 'failed' end,
          case when _error is null then '{}'::jsonb else jsonb_build_object('error', left(_error, 300)) end);
end;
$$;

-- ─── 10. Attribution de la période payée ───────────────────────────────
create or replace function private.grant_paid_period(_order public.payment_orders)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _p public.plans;
  _cur record;
  _days integer := _order.months * 30;
  _extra integer;
  _start timestamptz;
  _end timestamptz;
  _sub uuid;
  _mode text;
begin
  select * into _p from public.plans where id = _order.plan_id;
  select s.id, s.plan_id, s.current_period_end, pl.rank, pl.monthly_price_xof as price
    into _cur
    from public.subscriptions s join public.plans pl on pl.id = s.plan_id
   where s.user_id = _order.user_id and s.status in ('active', 'trialing', 'past_due')
     and (s.current_period_end is null or s.current_period_end > now())
     and s.plan_id <> 'free'
   order by s.created_at desc limit 1
   for update of s;

  if _cur.plan_id = _order.plan_id and _cur.current_period_end is not null then
    _mode := 'extend';
    _start := _cur.current_period_end;
    _end := _cur.current_period_end + make_interval(days => _days);
    update public.subscriptions set current_period_end = _end, provider = _order.provider, provider_ref = _order.id::text
     where id = _cur.id;
    _sub := _cur.id;
  elsif _cur.plan_id is not null and (_cur.rank > _p.rank or (_cur.plan_id = _order.plan_id and _cur.current_period_end is null)) then
    -- Offre en cours supérieure (ou sans échéance) : le montant payé prolonge l'offre en cours, au prorata des prix
    _mode := 'extend_current';
    if _cur.current_period_end is null then
      _start := null;
      _end := null;
      _sub := _cur.id;
    else
      _extra := floor(_days * _order.unit_price_xof::numeric / greatest(coalesce(_cur.price, _order.unit_price_xof), 1))::int;
      _start := _cur.current_period_end;
      _end := _cur.current_period_end + make_interval(days => _extra);
      update public.subscriptions set current_period_end = _end where id = _cur.id;
      _sub := _cur.id;
    end if;
  else
    -- Nouvelle offre (ou montée d'offre) : départ immédiat, jours restants convertis au prorata
    _mode := case when _cur.plan_id is null then 'new' else 'upgrade' end;
    _extra := 0;
    if _cur.plan_id is not null and _cur.current_period_end is not null then
      _extra := floor((extract(epoch from (_cur.current_period_end - now())) / 86400.0)
                      * coalesce(_cur.price, 0) / greatest(_p.monthly_price_xof, 1))::int;
    end if;
    update public.subscriptions set status = 'canceled'
     where user_id = _order.user_id and status in ('active', 'trialing', 'past_due');
    _start := now();
    _end := now() + make_interval(days => _days + _extra);
    insert into public.subscriptions (user_id, plan_id, status, current_period_start, current_period_end, provider, provider_ref)
    values (_order.user_id, _order.plan_id, 'active', _start, _end, _order.provider, _order.id::text)
    returning id into _sub;
  end if;
  return jsonb_build_object('mode', _mode, 'start', _start, 'end', _end, 'subscription', _sub, 'credit_days', coalesce(_extra, 0));
end;
$$;

create or replace function private.issue_receipt(_order public.payment_orders)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _year integer := extract(year from (now() at time zone 'utc'))::int;
  _n integer;
  _number text;
  _legal jsonb := coalesce((select value from public.app_settings where key = 'legal'), '{}'::jsonb);
  _plan_name text := (select name from public.plans where id = _order.plan_id);
begin
  insert into public.receipt_counters (year, last_number) values (_year, 1)
  on conflict (year) do update set last_number = public.receipt_counters.last_number + 1
  returning last_number into _n;
  _number := 'REC-' || _year || '-' || lpad(_n::text, 6, '0');
  insert into public.receipts (number, order_id, user_id, seller, buyer, lines, total_xof, provider, payment_method, provider_tx)
  values (_number, _order.id, _order.user_id, _legal,
          jsonb_build_object('name', _order.buyer_name, 'email', _order.buyer_email),
          jsonb_build_array(jsonb_build_object(
            'label', 'Abonnement GermySoft-Predict ' || _plan_name || ' — ' || _order.months || ' × 30 jours',
            'quantity', _order.months, 'unit_price_xof', _order.unit_price_xof, 'total_xof', _order.amount_xof,
            'period_start', _order.period_start, 'period_end', _order.period_end)),
          _order.amount_xof, _order.provider, _order.payment_method, _order.provider_tx);
  return _number;
end;
$$;

-- Résultat d'une vérification auprès du prestataire. Idempotent : un paiement accordé ne l'est qu'une fois.
-- _outcome : success | pending | failed | cancelled
create or replace function public.payment_apply(
  _order uuid, _outcome text, _amount integer, _currency text, _provider_tx text, _method text, _source text, _detail jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _o public.payment_orders;
  _grant jsonb;
  _receipt text;
begin
  if _outcome not in ('success', 'pending', 'failed', 'cancelled') then
    raise exception 'Résultat inconnu : %.', _outcome using errcode = '22023';
  end if;
  select * into _o from public.payment_orders where id = _order for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  insert into public.payment_events (order_id, source, outcome, amount_xof, currency, detail)
  values (_o.id, _source, _outcome, _amount, _currency, coalesce(_detail, '{}'::jsonb));
  update public.payment_orders set last_checked_at = now() where id = _o.id;

  if _o.status in ('paid', 'refunded') then
    return jsonb_build_object('ok', true, 'status', _o.status, 'unchanged', true);
  end if;

  if _outcome = 'success' then
    if _amount is distinct from _o.amount_xof or upper(coalesce(_currency, '')) <> _o.currency then
      update public.payment_orders
         set status = 'failed', failure_reason = format('Montant ou devise différents de la commande (%s %s reçus, %s XOF attendus).',
                                                       coalesce(_amount::text, '?'), coalesce(_currency, '?'), _o.amount_xof)
       where id = _o.id;
      insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
      values (null, 'payment.mismatch', 'payment_order', _o.id::text,
              jsonb_build_object('expected', _o.amount_xof, 'received', _amount, 'currency', _currency));
      return jsonb_build_object('ok', false, 'status', 'failed', 'reason', 'mismatch');
    end if;
    if _o.user_id is null then
      update public.payment_orders set status = 'paid', paid_at = now(), provider_tx = coalesce(_provider_tx, provider_tx),
             payment_method = coalesce(_method, payment_method), failure_reason = 'Compte supprimé avant le paiement : à rembourser.'
       where id = _o.id;
      return jsonb_build_object('ok', true, 'status', 'paid', 'orphan', true);
    end if;
    _grant := private.grant_paid_period(_o);
    update public.payment_orders
       set status = 'paid', paid_at = now(), failure_reason = null,
           provider_tx = coalesce(_provider_tx, provider_tx), payment_method = coalesce(_method, payment_method),
           period_start = (_grant ->> 'start')::timestamptz, period_end = (_grant ->> 'end')::timestamptz,
           subscription_id = (_grant ->> 'subscription')::uuid
     where id = _o.id
    returning * into _o;
    _receipt := private.issue_receipt(_o);
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (null, 'payment.paid', 'payment_order', _o.id::text,
            jsonb_build_object('user', _o.user_id, 'plan', _o.plan_id, 'months', _o.months, 'amount', _o.amount_xof,
                               'provider', _o.provider, 'mode', _grant ->> 'mode', 'receipt', _receipt));
    perform private.notify(_o.user_id, 'account', null, 'Paiement reçu',
      format('Votre offre %s est active jusqu''au %s. Reçu %s.', (select name from public.plans where id = _o.plan_id),
             coalesce(to_char(_o.period_end at time zone 'utc', 'DD/MM/YYYY'), 'sans échéance'), _receipt),
      '/abonnements', 'payment-' || _o.id::text);
    return jsonb_build_object('ok', true, 'status', 'paid', 'receipt', _receipt, 'period_end', _o.period_end, 'mode', _grant ->> 'mode');
  elsif _outcome in ('failed', 'cancelled') then
    update public.payment_orders
       set status = _outcome, failure_reason = coalesce(left(_detail ->> 'message', 300), failure_reason)
     where id = _o.id and status in ('created', 'pending');
    return jsonb_build_object('ok', true, 'status', _outcome);
  else
    update public.payment_orders set status = 'pending' where id = _o.id and status = 'created';
    return jsonb_build_object('ok', true, 'status', 'pending');
  end if;
end;
$$;

-- Commandes à vérifier par la tâche planifiée : en attente depuis au moins 3 minutes, non vérifiées depuis 10 minutes
create or replace function public.payment_orders_to_reconcile(_limit integer default 20)
returns setof public.payment_orders
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.payment_orders
   where status = 'pending'
     and created_at < now() - interval '3 minutes'
     and created_at > now() - make_interval(hours => (private.billing_settings() ->> 'pendingHours')::int)
     and (last_checked_at is null or last_checked_at < now() - interval '10 minutes')
   order by created_at
   limit greatest(1, least(_limit, 100));
$$;

create or replace function private.payments_reconcile_due()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.payment_orders
     where status = 'pending'
       and created_at < now() - interval '3 minutes'
       and created_at > now() - make_interval(hours => (private.billing_settings() ->> 'pendingHours')::int)
       and (last_checked_at is null or last_checked_at < now() - interval '10 minutes'));
$$;

create or replace function private.expire_stale_orders()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _n integer;
begin
  update public.payment_orders
     set status = 'expired', failure_reason = coalesce(failure_reason, 'Paiement non confirmé dans le délai.')
   where status in ('created', 'pending')
     and created_at < now() - make_interval(hours => (private.billing_settings() ->> 'pendingHours')::int);
  get diagnostics _n = row_count;
  return _n;
end;
$$;

-- ─── 11. Échéances, rappels et maintenance quotidienne ─────────────────
create or replace function private.subscription_maintenance()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _days integer := (private.billing_settings() ->> 'reminderDays')::int;
  _reminded integer := 0;
  _expired integer := 0;
  r record;
begin
  -- Rappel avant échéance (une fois par période ; jamais pendant une auto-exclusion)
  for r in
    select s.id, s.user_id, s.current_period_end, p.name
      from public.subscriptions s join public.plans p on p.id = s.plan_id
     where s.status = 'active' and s.plan_id <> 'free'
       and s.current_period_end > now() and s.current_period_end <= now() + make_interval(days => _days)
       and not exists (select 1 from public.responsible_gaming g where g.user_id = s.user_id and g.self_excluded_until > now())
  loop
    if private.notify(r.user_id, 'account', null, 'Votre offre arrive à échéance',
         format('Votre offre %s prend fin le %s (UTC). Aucun prélèvement automatique : renouvelez-la depuis la page Abonnements si vous le souhaitez.',
                r.name, to_char(r.current_period_end at time zone 'utc', 'DD/MM/YYYY à HH24:MI')),
         '/abonnements', 'sub-reminder-' || r.id::text || '-' || to_char(r.current_period_end, 'YYYYMMDD')) then
      _reminded := _reminded + 1;
    end if;
  end loop;

  -- Échéance : retour à l'offre Free
  for r in
    select s.id, s.user_id, p.name
      from public.subscriptions s join public.plans p on p.id = s.plan_id
     where s.status in ('active', 'trialing', 'past_due') and s.plan_id <> 'free'
       and s.current_period_end is not null and s.current_period_end <= now()
  loop
    update public.subscriptions set status = 'expired' where id = r.id;
    if not exists (select 1 from public.subscriptions where user_id = r.user_id and status in ('active', 'trialing', 'past_due')) then
      insert into public.subscriptions (user_id, plan_id, status, provider) values (r.user_id, 'free', 'active', 'expiry');
    end if;
    perform private.notify(r.user_id, 'account', null, 'Offre arrivée à échéance',
      format('Votre offre %s a pris fin : votre compte est revenu à l''offre Free.', r.name), '/abonnements', 'sub-expired-' || r.id::text);
    _expired := _expired + 1;
  end loop;

  return jsonb_build_object('reminded', _reminded, 'expired', _expired,
                            'orders_expired', private.expire_stale_orders(),
                            'limits_applied', private.rg_apply_due(null),
                            'at', now());
end;
$$;

create or replace function private.run_billing_maintenance()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _r jsonb := private.subscription_maintenance();
begin
  insert into public.app_settings (key, value) values ('billing_state', _r)
  on conflict (key) do update set value = excluded.value;
  return _r;
end;
$$;

-- ─── 12. Administration : vue d'ensemble, remboursement, fiche utilisateur
create or replace function public.admin_billing_overview(_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  _since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(_days, 30), 366)));
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'days', greatest(1, least(coalesce(_days, 30), 366)),
    'settings', private.billing_settings(),
    'providers', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'state', state, 'message', message,
                                                               'last_checked_at', last_checked_at, 'last_latency_ms', last_latency_ms) order by id), '[]'::jsonb)
                    from public.provider_status where kind = 'payment'),
    'paid', (select jsonb_build_object('count', count(*), 'amount_xof', coalesce(sum(amount_xof), 0))
               from public.payment_orders where status = 'paid' and paid_at >= _since),
    'refunded', (select jsonb_build_object('count', count(*), 'amount_xof', coalesce(sum(amount_xof), 0))
                   from public.payment_orders where status = 'refunded' and refunded_at >= _since),
    'by_plan', (select coalesce(jsonb_object_agg(plan_id, jsonb_build_object('count', n, 'amount_xof', a)), '{}'::jsonb)
                  from (select plan_id, count(*) n, sum(amount_xof) a from public.payment_orders
                         where status = 'paid' and paid_at >= _since group by plan_id) x),
    'by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
                    from (select status, count(*) n from public.payment_orders where created_at >= _since group by status) x),
    'active_paid', (select coalesce(jsonb_object_agg(plan_id, n), '{}'::jsonb)
                      from (select s.plan_id, count(*) n from public.subscriptions s
                             where s.status in ('active', 'trialing', 'past_due') and s.plan_id <> 'free'
                               and (s.current_period_end is null or s.current_period_end > now())
                             group by s.plan_id) x),
    'expiring_7d', (select count(*) from public.subscriptions s
                     where s.status = 'active' and s.plan_id <> 'free'
                       and s.current_period_end > now() and s.current_period_end <= now() + interval '7 days'),
    'last_event_at', (select max(created_at) from public.payment_events),
    'maintenance', (select value from public.app_settings where key = 'billing_state')
  );
end;
$$;

create or replace function public.admin_payment_refund(_order uuid, _note text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _o public.payment_orders;
  _revoked boolean := false;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(_note, '')), '') is null then
    raise exception 'Indiquez la référence ou le motif du remboursement.' using errcode = '22023';
  end if;
  select * into _o from public.payment_orders where id = _order for update;
  if not found then
    raise exception 'Commande introuvable.' using errcode = '22023';
  end if;
  if _o.status <> 'paid' then
    raise exception 'Seule une commande payée peut être marquée remboursée.' using errcode = '22023';
  end if;
  update public.payment_orders set status = 'refunded', refunded_at = now(), refund_note = left(trim(_note), 300) where id = _o.id;
  insert into public.payment_events (order_id, source, outcome, amount_xof, currency, detail)
  values (_o.id, 'admin', 'refunded', _o.amount_xof, _o.currency, jsonb_build_object('note', left(trim(_note), 300)));
  -- La période accordée par cette commande est retirée si elle est encore en cours
  if _o.subscription_id is not null and _o.user_id is not null then
    update public.subscriptions set status = 'canceled'
     where id = _o.subscription_id and provider_ref = _o.id::text and status in ('active', 'trialing', 'past_due')
       and (current_period_end is null or current_period_end > now());
    _revoked := found;
    if _revoked and not exists (select 1 from public.subscriptions where user_id = _o.user_id and status in ('active', 'trialing', 'past_due')) then
      insert into public.subscriptions (user_id, plan_id, status, provider) values (_o.user_id, 'free', 'active', 'refund');
    end if;
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'payment.refund', 'payment_order', _o.id::text,
          jsonb_build_object('user', _o.user_id, 'amount', _o.amount_xof, 'note', left(trim(_note), 300), 'subscription_revoked', _revoked));
  return jsonb_build_object('ok', true, 'subscription_revoked', _revoked);
end;
$$;

create or replace function public.admin_user_detail(_target uuid)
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
    'profile', (select to_jsonb(p) - 'notification_prefs' from public.profiles p where p.id = _target),
    'last_sign_in_at', (select u.last_sign_in_at from auth.users u where u.id = _target),
    'roles', coalesce((select jsonb_agg(role) from public.user_roles where user_id = _target), '[]'::jsonb),
    'subscriptions', coalesce((select jsonb_agg(jsonb_build_object('plan_id', plan_id, 'status', status, 'start', current_period_start,
                                                                    'end', current_period_end, 'provider', provider, 'created_at', created_at)
                                                 order by created_at desc)
                                 from (select * from public.subscriptions where user_id = _target order by created_at desc limit 20) s), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(to_jsonb(o) - 'quote' - 'checkout_url' order by o.created_at desc)
                          from (select * from public.payment_orders where user_id = _target order by created_at desc limit 20) o), '[]'::jsonb),
    'usage_today', coalesce((select jsonb_object_agg(metric, used) from public.usage_counters
                              where user_id = _target and period_start = (now() at time zone 'utc')::date), '{}'::jsonb),
    'minutes_today', coalesce((select minutes from public.usage_minutes where user_id = _target and day = (now() at time zone 'utc')::date), 0),
    'responsible_gaming', (select to_jsonb(g) from public.responsible_gaming g where g.user_id = _target),
    'favorites', (select count(*) from public.favorites where user_id = _target),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', action, 'created_at', created_at, 'details', details) order by created_at desc)
                         from (select * from public.audit_logs where entity_id = _target::text order by created_at desc limit 15) a), '[]'::jsonb)
  );
end;
$$;

-- ─── 13. Compte : contenu renvoyé à l'utilisateur ──────────────────────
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
    'subscription', (select jsonb_build_object('plan_id', s.plan_id, 'status', s.status, 'current_period_start', s.current_period_start,
                                               'current_period_end', s.current_period_end, 'provider', s.provider)
                       from public.subscriptions s
                      where s.user_id = (select auth.uid()) and s.status in ('active', 'trialing', 'past_due')
                        and (s.current_period_end is null or s.current_period_end > now())
                      order by s.created_at desc limit 1),
    'staff_roles', coalesce((select jsonb_agg(r.role) from public.user_roles r where r.user_id = (select auth.uid())), '[]'::jsonb),
    'usage_today', coalesce((select jsonb_object_agg(u.metric, u.used) from public.usage_counters u
                              where u.user_id = (select auth.uid()) and u.period_start = (now() at time zone 'utc')::date), '{}'::jsonb),
    'minutes_today', coalesce((select m.minutes from public.usage_minutes m
                                where m.user_id = (select auth.uid()) and m.day = (now() at time zone 'utc')::date), 0),
    'responsible_gaming', (select to_jsonb(g) from public.responsible_gaming g where g.user_id = (select auth.uid()))
  ) end;
$$;

-- Suppression du compte (Edge Function « account ») : contrôles préalables
create or replace function public.account_deletion_check(_user uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.responsible_gaming where user_id = _user and self_excluded_until > now()) then
    return jsonb_build_object('ok', false, 'message',
      'Votre compte ne peut pas être supprimé pendant une auto-exclusion : elle doit d''abord arriver à son terme.');
  end if;
  if private._has_role(_user, 'admin') then
    return jsonb_build_object('ok', false, 'message', 'Un compte administrateur ne peut pas être supprimé : retirez d''abord le rôle.');
  end if;
  if exists (select 1 from public.payment_orders where user_id = _user and status = 'pending' and created_at > now() - interval '24 hours') then
    return jsonb_build_object('ok', false, 'message', 'Un paiement est en cours de confirmation : réessayez dans quelques heures.');
  end if;
  update public.payment_orders set status = 'cancelled', failure_reason = 'Compte supprimé.'
   where user_id = _user and status = 'created';
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.account_record_deletion(_user uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (null, 'user.delete', 'user', _user::text, jsonb_build_object('at', now()));
$$;

-- ─── 14. Droits ────────────────────────────────────────────────────────
revoke all on function public.payment_record_health(text, boolean, integer, text, boolean) from public, anon, authenticated;
revoke all on function public.payment_begin(uuid, public.plan_tier, integer) from public, anon, authenticated;
revoke all on function public.payment_set_checkout(uuid, boolean, text, text, text) from public, anon, authenticated;
revoke all on function public.payment_apply(uuid, text, integer, text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.payment_orders_to_reconcile(integer) from public, anon, authenticated;
revoke all on function public.account_deletion_check(uuid) from public, anon, authenticated;
revoke all on function public.account_record_deletion(uuid) from public, anon, authenticated;
grant execute on function public.account_record_deletion(uuid) to service_role;
grant execute on function public.payment_record_health(text, boolean, integer, text, boolean) to service_role;
grant execute on function public.payment_begin(uuid, public.plan_tier, integer) to service_role;
grant execute on function public.payment_set_checkout(uuid, boolean, text, text, text) to service_role;
grant execute on function public.payment_apply(uuid, text, integer, text, text, text, text, jsonb) to service_role;
grant execute on function public.payment_orders_to_reconcile(integer) to service_role;
grant execute on function public.account_deletion_check(uuid) to service_role;

revoke all on function public.payment_quote(public.plan_tier, integer) from public, anon;
revoke all on function public.rg_set_limits(integer, integer) from public, anon;
revoke all on function public.rg_cancel_pending() from public, anon;
revoke all on function public.rg_heartbeat() from public, anon;
revoke all on function public.admin_set_billing_settings(jsonb) from public, anon;
revoke all on function public.admin_set_legal_settings(jsonb) from public, anon;
revoke all on function public.admin_set_rg_settings(jsonb) from public, anon;
revoke all on function public.admin_update_plan(public.plan_tier, jsonb) from public, anon;
revoke all on function public.admin_set_suspension(uuid, boolean, text) from public, anon;
revoke all on function public.admin_billing_overview(integer) from public, anon;
revoke all on function public.admin_payment_refund(uuid, text) from public, anon;
revoke all on function public.admin_user_detail(uuid) from public, anon;
grant execute on function public.payment_quote(public.plan_tier, integer) to authenticated;
grant execute on function public.rg_set_limits(integer, integer) to authenticated;
grant execute on function public.rg_cancel_pending() to authenticated;
grant execute on function public.rg_heartbeat() to authenticated;
grant execute on function public.admin_set_billing_settings(jsonb) to authenticated;
grant execute on function public.admin_set_legal_settings(jsonb) to authenticated;
grant execute on function public.admin_set_rg_settings(jsonb) to authenticated;
grant execute on function public.admin_update_plan(public.plan_tier, jsonb) to authenticated;
grant execute on function public.admin_set_suspension(uuid, boolean, text) to authenticated;
grant execute on function public.admin_billing_overview(integer) to authenticated;
grant execute on function public.admin_payment_refund(uuid, text) to authenticated;
grant execute on function public.admin_user_detail(uuid) to authenticated;

revoke all on function public.get_public_settings() from public;
grant execute on function public.get_public_settings() to anon, authenticated;

revoke all on function private.billing_settings() from public, anon, authenticated;
revoke all on function private.is_suspended(uuid) from public, anon, authenticated;
revoke all on function private.rg_apply_due(uuid) from public, anon, authenticated;
revoke all on function private.daily_limit_reached(uuid) from public, anon, authenticated;
revoke all on function private.billing_quote(uuid, public.plan_tier, integer, timestamptz) from public, anon, authenticated;
revoke all on function private.grant_paid_period(public.payment_orders) from public, anon, authenticated;
revoke all on function private.issue_receipt(public.payment_orders) from public, anon, authenticated;
revoke all on function private.payments_reconcile_due() from public, anon, authenticated;
revoke all on function private.expire_stale_orders() from public, anon, authenticated;
revoke all on function private.subscription_maintenance() from public, anon, authenticated;
revoke all on function private.run_billing_maintenance() from public, anon, authenticated;
revoke all on function private.guard_receipt() from public, anon, authenticated;
revoke all on function private.consume_quota_for(uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function private.check_settings(jsonb, jsonb) from public, anon, authenticated;
