-- @requires-supabase-extensions (pg_cron, pg_net) : non exécutée par les tests locaux
-- ════════════════════════════════════════════════════════════════════
-- Phase 10 : tâches planifiées de la facturation.
--  • gsp-payments-reconcile : toutes les 10 minutes, appelle l'Edge Function
--    « payments » uniquement si des commandes attendent une vérification
--    (paiement non notifié par le prestataire, client parti avant le retour).
--  • gsp-billing-maintenance : chaque jour à 04:20 UTC (rappels avant échéance,
--    retour à l'offre Free, expiration des commandes, limites de jeu
--    responsable arrivées au terme du délai de réflexion).
-- ════════════════════════════════════════════════════════════════════

create or replace function private.invoke_payments_reconcile()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.payments_reconcile_due() then
    return null;
  end if;
  return net.http_post(
    url := 'https://ndedvbemwwksrzvdsqzy.supabase.co/functions/v1/payments',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from private.app_secrets where name = 'cron_secret')
    ),
    body := '{"action": "reconcile"}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$$;
revoke all on function private.invoke_payments_reconcile() from public, anon, authenticated, service_role;

select cron.schedule('gsp-payments-reconcile', '*/10 * * * *', $$select private.invoke_payments_reconcile()$$);
select cron.schedule('gsp-billing-maintenance', '20 4 * * *', $$select private.run_billing_maintenance()$$);
