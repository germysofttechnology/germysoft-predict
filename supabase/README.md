# Supabase

Ce dossier accueillera en Phase 2 :

- `migrations/` — schéma SQL versionné et politiques RLS ;
- `functions/` — Edge Functions (`sports-sync`, `odds-sync`, `stats-engine`, `ai-orchestrator`, `ai-health`, `settle-predictions`) ;
- `seed.sql` — compétitions et marchés de référence (aucune donnée de match inventée).

Les clés des fournisseurs se déclarent avec `supabase secrets set NOM=valeur`, jamais dans le code ni dans `.env` du frontend.
