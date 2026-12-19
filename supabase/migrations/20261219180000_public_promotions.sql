-- GermySoft-Predict — Phase 11 : promotions visibles sur la page Abonnements.
-- La table public.promotions reste réservée aux administrateurs (RLS inchangée).
-- Cette fonction ne renvoie que les promotions en cours, sans identifiant interne
-- ni auteur, pour les visiteurs non connectés comme pour les comptes.

create or replace function public.get_public_promotions()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(
             jsonb_build_object(
               'plan_id', pr.plan_id,
               'months', pr.months,
               'percent', pr.percent,
               'label', pr.label,
               'ends_at', pr.ends_at
             )
             order by pr.ends_at
           )
      from public.promotions pr
     where pr.starts_at <= now()
       and pr.ends_at > now()
  ), '[]'::jsonb);
$$;

revoke all on function public.get_public_promotions() from public;
grant execute on function public.get_public_promotions() to anon, authenticated;
