-- @requires-supabase-extensions (pg_cron) : non exécutée par les tests locaux
-- ════════════════════════════════════════════════════════════════════
-- Phase 9 : balayage nocturne du règlement (03:40 UTC). Le règlement se fait
-- d'abord en temps réel (déclencheur sur les résultats importés) ; ce balayage
-- reprend les rencontres restées en attente (score du temps réglementaire reçu
-- plus tard, import interrompu…). Une prédiction réglée ne change jamais.
-- ════════════════════════════════════════════════════════════════════

select cron.schedule('gsp-settle', '40 3 * * *', $$select private.settle_pending()$$);
