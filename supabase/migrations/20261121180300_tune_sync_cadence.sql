-- @requires-supabase-extensions (pg_cron) : non exécutée par les tests locaux
-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 3.4 : cadences adaptées aux offres gratuites.
--  • API-Football gratuit : 100 requêtes/jour. Calendrier ≈ 9, classements ≈ 20,
--    résultats horaires ≈ 32 → environ 61 requêtes/jour, marge pour les actions manuelles.
--  • The Odds API gratuit : 500 crédits/mois. Une requête = 2 crédits (1X2 + totaux)
--    par compétition : un relevé quotidien reste sous le quota pour ≤ 8 compétitions.
-- À accélérer après passage à une offre payante.
-- ════════════════════════════════════════════════════════════════════

select cron.unschedule('gsp-results');
select cron.schedule('gsp-results', '5 0,1,10-23 * * *', $$select private.invoke_sports_sync('results')$$);

select cron.unschedule('gsp-odds');
select cron.schedule('gsp-odds', '20 9 * * *', $$select private.invoke_sports_sync('odds')$$);
