-- @requires-supabase-extensions (pg_cron) : non exécutée par les tests locaux
-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 6 : maintenance quotidienne du consensus.
-- Après le règlement des résultats de la veille, la performance des sources
-- est recalculée, puis le consensus des rencontres à venir (les poids peuvent
-- avoir changé). Le recalcul après chaque exécution du moteur et chaque
-- analyse IA se fait par déclencheur, sans tâche planifiée.
-- ════════════════════════════════════════════════════════════════════
select cron.schedule('gsp-consensus-maintenance', '35 3 * * *', $$select private.run_consensus_maintenance()$$);
