-- GermySoft-Predict — Fraîcheur réelle des données affichée sur le tableau de bord.
-- La table public.sync_runs reste réservée aux administrateurs (RLS inchangée).
-- Cette fonction ne renvoie, par tâche de synchronisation, que la date du dernier
-- succès et celle du dernier échec sur 7 jours : aucun message d'erreur fournisseur,
-- aucun identifiant de fournisseur, et rien pour les visiteurs non connectés.

create or replace function public.get_sync_freshness()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null then '[]'::jsonb
    else coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'job', f.job,
                 'last_success_at', f.last_ok,
                 'last_failure_at', f.last_ko
               )
               order by f.job
             )
        from (
          select sr.job,
                 max(sr.finished_at) filter (where sr.status in ('success', 'partial')) as last_ok,
                 max(sr.finished_at) filter (where sr.status = 'failed') as last_ko
            from public.sync_runs sr
           where sr.job in ('fixtures', 'results', 'odds', 'standings')
             and sr.started_at > now() - interval '7 days'
           group by sr.job
        ) f
    ), '[]'::jsonb)
  end;
$$;

revoke all on function public.get_sync_freshness() from public;
revoke all on function public.get_sync_freshness() from anon;
grant execute on function public.get_sync_freshness() to authenticated;
