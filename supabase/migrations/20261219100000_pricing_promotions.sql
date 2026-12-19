-- ═══════════════════════════════════════════════════════════════════════
-- Phase 10 (suite) : prix saisis librement par durée, promotions datées
--
--   • Le prix de chaque durée (1 à 24 mois) est saisi par l'administrateur.
--     Sans prix saisi pour une durée, l'ancien calcul « prix mensuel × durée »
--     reste appliqué (compatibilité).
--   • Une promotion ajoute une remise en pourcentage, limitée à une offre
--     et/ou une durée, pendant une période donnée. La meilleure remise active
--     s'applique ; le montant est arrondi au multiple de 5 FCFA inférieur,
--     et ne descend jamais sous 100 FCFA.
--   • Le montant calculé ici est le seul montant payé : il est vérifié
--     auprès du prestataire à l'identique.
-- ═══════════════════════════════════════════════════════════════════════

-- ─── 1. Prix par durée ─────────────────────────────────────────────────
create table public.plan_prices (
  plan_id public.plan_tier not null references public.plans (id) on delete cascade,
  months smallint not null check (months between 1 and 24),
  price_xof integer not null check (price_xof >= 100 and price_xof % 5 = 0),
  updated_at timestamptz not null default now(),
  primary key (plan_id, months)
);
alter table public.plan_prices enable row level security;
create policy "plan_prices_select_all" on public.plan_prices for select to anon, authenticated using (true);
revoke all on public.plan_prices from anon, authenticated;
grant select on public.plan_prices to anon, authenticated;

-- ─── 2. Promotions ─────────────────────────────────────────────────────
create table public.promotions (
  id uuid primary key default gen_random_uuid(),
  plan_id public.plan_tier references public.plans (id) on delete cascade,
  months smallint check (months is null or months between 1 and 24),
  percent smallint not null check (percent between 1 and 90),
  label text not null check (char_length(label) between 1 and 80),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  constraint promotions_period_check check (ends_at > starts_at)
);
create index promotions_period_idx on public.promotions (starts_at, ends_at);
alter table public.promotions enable row level security;
create policy "promotions_select_admin" on public.promotions for select to authenticated
  using ((select private.is_admin()));
revoke all on public.promotions from anon;
revoke insert, update, delete on public.promotions from authenticated;

-- Commande : le prix unitaire peut être inférieur à 100 FCFA quand la durée est longue
alter table public.payment_orders drop constraint if exists payment_orders_unit_price_xof_check;
alter table public.payment_orders add constraint payment_orders_unit_price_xof_check check (unit_price_xof >= 1);

-- ─── 3. Fonctions de calcul (privées) ──────────────────────────────────
-- Prix d'une durée : prix saisi, sinon prix mensuel × durée
create or replace function private.base_price(_plan public.plan_tier, _months integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select pp.price_xof from public.plan_prices pp where pp.plan_id = _plan and pp.months = _months),
    (select p.monthly_price_xof * _months from public.plans p where p.id = _plan and p.monthly_price_xof is not null)
  );
$$;

-- Meilleure promotion active à l'instant donné : la remise la plus forte, puis la plus ancienne
create or replace function private.best_promotion(_plan public.plan_tier, _months integer, _at timestamptz)
returns public.promotions
language sql
stable
security definer
set search_path = ''
as $$
  select pr from public.promotions pr
   where (pr.plan_id is null or pr.plan_id = _plan)
     and (pr.months is null or pr.months = _months)
     and pr.starts_at <= _at and pr.ends_at > _at
   order by pr.percent desc, pr.starts_at asc
   limit 1;
$$;

-- Montant après remise : multiple de 5 FCFA inférieur, 100 FCFA au minimum
create or replace function private.discounted(_base integer, _percent integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select greatest(100, (floor(_base * (100 - _percent) / 100.0 / 5) * 5)::integer);
$$;

-- ─── 4. Devis : même calcul pour l'affichage et pour l'attribution ─────
-- Mode new : nouvelle période à partir de maintenant.
-- Mode extend : même offre, la période s'ajoute à l'échéance actuelle.
-- Mode upgrade : offre supérieure, les jours restants sont convertis au prorata
-- des prix d'un mois.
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
  _cur_ref integer;
  _durations jsonb := private.billing_settings() -> 'durations';
  _days integer;
  _credit integer := 0;
  _start timestamptz;
  _end timestamptz;
  _mode text;
  _remaining numeric;
  _base integer;
  _ref integer;
  _final integer;
  _promo public.promotions;
begin
  select * into _p from public.plans where id = _plan;
  if not found or _plan = 'free' then
    return jsonb_build_object('ok', false, 'reason', 'plan', 'message', 'Offre non disponible à l''achat.');
  end if;
  if not _p.active then
    return jsonb_build_object('ok', false, 'reason', 'plan', 'message', 'Cette offre n''est plus proposée.');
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

  _base := private.base_price(_plan, _months);
  if _base is null then
    return jsonb_build_object('ok', false, 'reason', 'price', 'message', 'Le prix de cette durée n''est pas encore fixé.');
  end if;
  _promo := private.best_promotion(_plan, _months, _at);
  _final := case when _promo.id is null then _base else private.discounted(_base, _promo.percent) end;
  _ref := coalesce(private.base_price(_plan, 1), _base / _months, 0);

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
    _cur_ref := coalesce(private.base_price(_cur.plan_id, 1), _cur.price, 0);
    _remaining := extract(epoch from (_cur.current_period_end - _at)) / 86400.0;
    _credit := case when _ref > 0 then floor(_remaining * _cur_ref / _ref)::int else 0 end;
    _start := _at;
    _end := _at + make_interval(days => _days + _credit);
  end if;

  return jsonb_build_object(
    'ok', true, 'mode', _mode, 'plan', _plan, 'plan_name', _p.name, 'months', _months, 'days', _days,
    'unit_price_xof', round(_final::numeric / _months)::int,
    'base_amount_xof', _base, 'discount_xof', _base - _final, 'amount_xof', _final, 'currency', 'XOF',
    'promo_label', _promo.label, 'promo_percent', _promo.percent,
    'credit_days', _credit, 'current_plan', _cur.plan_id, 'current_end', _cur.current_period_end,
    'period_start', _start, 'period_end', _end);
end;
$$;

-- ─── 5. Administration : prix par durée ────────────────────────────────
create or replace function public.admin_set_plan_prices(_plan public.plan_tier, _prices jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _k text;
  _v jsonb;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if _plan = 'free' then
    raise exception 'L''offre Free reste gratuite.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.plans where id = _plan) then
    raise exception 'Offre inconnue.' using errcode = '22023';
  end if;
  -- Un objet vide retire tous les prix saisis : les durées reprennent « prix d'un mois × durée »
  if _prices is null or jsonb_typeof(_prices) <> 'object' then
    raise exception 'Prix attendus sous forme d''objet {"durée": prix}.' using errcode = '22023';
  end if;
  for _k, _v in select * from jsonb_each(_prices) loop
    if _k !~ '^([1-9]|1[0-9]|2[0-4])$' then
      raise exception 'Durée invalide : % (de 1 à 24 mois).', _k using errcode = '22023';
    end if;
    if jsonb_typeof(_v) <> 'number' or (_v #>> '{}')::numeric <> trunc((_v #>> '{}')::numeric) then
      raise exception 'Prix de % mois : nombre entier de FCFA attendu.', _k using errcode = '22023';
    end if;
    if (_v #>> '{}')::numeric < 100 or (_v #>> '{}')::numeric % 5 <> 0 then
      raise exception 'Prix de % mois : au moins 100 FCFA et multiple de 5.', _k using errcode = '22023';
    end if;
  end loop;

  -- Remplace l'ensemble des prix de l'offre
  delete from public.plan_prices where plan_id = _plan;
  insert into public.plan_prices (plan_id, months, price_xof)
  select _plan, x.k::smallint, (x.v #>> '{}')::int from jsonb_each(_prices) as x(k, v);

  -- Le prix d'un mois reste reporté sur l'offre (affichage et prorata) ;
  -- sans prix saisi pour 1 mois, la valeur précédente est conservée
  update public.plans
     set monthly_price_xof = coalesce(
           (select pp.price_xof from public.plan_prices pp where pp.plan_id = _plan and pp.months = 1),
           monthly_price_xof)
   where id = _plan;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'plan.prices', 'plan', _plan::text, _prices);

  return (select coalesce(jsonb_agg(jsonb_build_object('months', pp.months, 'price_xof', pp.price_xof) order by pp.months), '[]'::jsonb)
            from public.plan_prices pp where pp.plan_id = _plan);
end;
$$;

-- ─── 6. Administration : promotions ────────────────────────────────────
create or replace function public.admin_create_promotion(
  _plan public.plan_tier, _months integer, _percent integer, _label text, _starts timestamptz, _ends timestamptz
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  _id uuid;
begin
  if not private.is_admin() then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if _plan = 'free' then
    raise exception 'Aucune promotion sur l''offre Free.' using errcode = '22023';
  end if;
  if _plan is not null and not exists (select 1 from public.plans where id = _plan) then
    raise exception 'Offre inconnue.' using errcode = '22023';
  end if;
  if _percent is null or _percent < 1 or _percent > 90 then
    raise exception 'Remise : entre 1 et 90 %%.' using errcode = '22023';
  end if;
  if _months is not null and (_months < 1 or _months > 24) then
    raise exception 'Durée de la promotion : entre 1 et 24 mois, ou toutes les durées.' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(_label, '')), '') is null or char_length(trim(_label)) > 80 then
    raise exception 'Libellé : 1 à 80 caractères.' using errcode = '22023';
  end if;
  if _starts is null or _ends is null or _ends <= _starts then
    raise exception 'Période invalide : la fin doit suivre le début.' using errcode = '22023';
  end if;
  if _ends <= now() then
    raise exception 'La promotion doit se terminer dans le futur.' using errcode = '22023';
  end if;

  insert into public.promotions (plan_id, months, percent, label, starts_at, ends_at, created_by)
  values (_plan, _months, _percent, trim(_label), _starts, _ends, (select auth.uid()))
  returning id into _id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'promotion.create', 'promotion', _id::text,
          jsonb_build_object('plan', _plan, 'months', _months, 'percent', _percent, 'label', trim(_label),
                             'starts_at', _starts, 'ends_at', _ends));
  return _id;
end;
$$;

-- Une promotion en cours se termine maintenant ; une promotion future est supprimée
create or replace function public.admin_end_promotion(_id uuid)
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
  update public.promotions set ends_at = now()
   where id = _id and starts_at <= now() and ends_at > now();
  if not found then
    delete from public.promotions where id = _id and starts_at > now();
    if not found then
      raise exception 'Promotion introuvable ou déjà terminée.' using errcode = '22023';
    end if;
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'promotion.end', 'promotion', _id::text, '{}'::jsonb);
end;
$$;

create or replace function public.admin_list_promotions()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.is_admin() then coalesce((
    select jsonb_agg(jsonb_build_object('id', pr.id, 'plan_id', pr.plan_id, 'months', pr.months, 'percent', pr.percent,
                                        'label', pr.label, 'starts_at', pr.starts_at, 'ends_at', pr.ends_at)
                     order by pr.ends_at desc)
      from public.promotions pr), '[]'::jsonb)
  else '[]'::jsonb end;
$$;

-- ─── 7. Droits ─────────────────────────────────────────────────────────
revoke all on function private.base_price(public.plan_tier, integer) from public, anon, authenticated;
revoke all on function private.best_promotion(public.plan_tier, integer, timestamptz) from public, anon, authenticated;
revoke all on function private.discounted(integer, integer) from public, anon, authenticated;
revoke all on function public.admin_set_plan_prices(public.plan_tier, jsonb) from public, anon;
revoke all on function public.admin_create_promotion(public.plan_tier, integer, integer, text, timestamptz, timestamptz) from public, anon;
revoke all on function public.admin_end_promotion(uuid) from public, anon;
revoke all on function public.admin_list_promotions() from public, anon;
grant execute on function public.admin_set_plan_prices(public.plan_tier, jsonb) to authenticated;
grant execute on function public.admin_create_promotion(public.plan_tier, integer, integer, text, timestamptz, timestamptz) to authenticated;
grant execute on function public.admin_end_promotion(uuid) to authenticated;
grant execute on function public.admin_list_promotions() to authenticated;
