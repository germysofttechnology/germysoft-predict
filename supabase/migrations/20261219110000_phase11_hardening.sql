-- Phase 11 : durcissement issu des conseillers Supabase.
-- 1) Index couvrant les clés étrangères de promotions (performance des jointures et suppressions).
-- 2) Une politique SELECT par rôle sur plans au lieu de deux permissives pour authenticated.
--    anon ne peut pas appeler private.is_admin() : il ne voit que les offres actives, comme avant.
--    authenticated voit les offres actives, et toutes les offres s'il est admin.

create index if not exists promotions_created_by_idx on public.promotions (created_by);
create index if not exists promotions_plan_id_idx on public.promotions (plan_id);

drop policy if exists plans_select_active on public.plans;
drop policy if exists plans_select_admin on public.plans;

create policy plans_select_anon on public.plans
  for select
  to anon
  using (active);

create policy plans_select_authenticated on public.plans
  for select
  to authenticated
  using (active or (select private.is_admin()));
