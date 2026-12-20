-- @requires-supabase-extensions (pg_cron) : non exécutée par les tests locaux
-- Alertes de cotes : vérification toutes les 10 minutes (pas d'appel fournisseur, lecture des cotes déjà enregistrées).
select cron.schedule('gsp-odds-alerts', '*/10 * * * *', $$select private.check_odds_alerts()$$);
