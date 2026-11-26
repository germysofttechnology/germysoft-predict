# CLAUDE.md — GermySoft-Predict

Instructions pour Claude Code sur ce dépôt.

## Projet
Plateforme SaaS d'analyse et de prédiction sportive (GermySoft-Technology). Interface en français.
Pile : React 18 + TypeScript strict + Vite + Tailwind 3 (shadcn/ui) + TanStack Query + Supabase.

## Commandes
- `npm run dev` — développement (port 8080)
- `npm test` — tests Vitest (moteur statistique, adaptateurs, conversions)
- `npm run test:db` — tests du schéma SQL et des RLS (à lancer après toute migration)
- `npm run typecheck && npm run lint && npm run build` — à lancer avant chaque commit

## Règles impératives
1. Jamais de clé secrète (OpenAI, Anthropic, DeepSeek, API sportives) dans `src/` ou `.env` frontend : Supabase Secrets + Edge Functions uniquement.
2. Jamais de statistique, résultat ou statut inventé. Donnée manquante = affichée comme manquante. Statut « connected » uniquement après un test réel horodaté.
3. Les données de démonstration restent dans `src/services/demo/`, fictives et signalées (bandeau, badges).
4. Toute nouvelle source passe par l'interface `DataSource` (`src/services/data/DataSource.ts`).
5. Les fonctions mathématiques vont dans `src/lib/stats/` (interface) ou dans le moteur (`@engine`), toujours avec des tests.
6. Pas de bouton sans action ; un module non prêt affiche sa fiche (`ModulePage`).
7. Aucune formulation présentant un pari comme sûr ou gagnant.
8. Développer phase par phase (docs/ROADMAP.md) sans casser l'existant.
9. Toute modification de schéma passe par une nouvelle migration dans `supabase/migrations/` (ne jamais réécrire une migration appliquée), avec RLS et tests dans `supabase/tests/`.
10. Fonctions d'autorisation internes : schéma `private`. Seules les fonctions prévues pour le client restent dans `public`.
11. Edge Functions : logique pure dans `lib/` (testée par Vitest), Deno uniquement dans `index.ts`. Vérifier avec `deno check` avant tout déploiement.
12. Les cadences planifiées doivent respecter les quotas des offres des fournisseurs (voir migration tune_sync_cadence).
13. Le moteur statistique vit dans `supabase/functions/_shared/engine/` (alias `@engine`) : code pur, sans API Deno ni DOM, importé par l'Edge Function et par la démo. Tout nouveau modèle implémente `ModelDefinition` (registry.ts) et passe par la validation chronologique ; aucune probabilité n'est publiée sans validation réussie.
14. Une fréquence simulée n'est jamais présentée comme une probabilité garantie ; une espérance positive n'est jamais présentée comme un gain.
15. Les IA passent exclusivement par l'Edge Function `ai-orchestrator` : contexte construit en base (`ai_match_context`, aucune donnée externe), sortie validée par `ANALYSIS_SCHEMA` + `validateAnalysis` (somme 1X2, plafond 95 %, aucune formulation de certitude), une seule nouvelle tentative pour les erreurs transitoires. Toute évolution du prompt change `PROMPT_VERSION`.
16. Le détail technique des erreurs IA reste dans `ai_calls` (administrateurs) ; `ai_outputs` ne contient que des messages destinés aux utilisateurs. Le coût n'est calculé qu'à partir des tarifs saisis par un administrateur, jamais estimé.
17. Le consensus fait foi en SQL (`private.consensus_compute`) ; `src/lib/stats/consensus.ts` en est la copie pour la démo. Toute modification de la méthode se fait dans les deux, avec régénération et vérification de `supabase/tests/consensus_vectors.json` (testé côté Vitest et côté PGlite). Aucun poids n'est fixé à la main : seule la performance mesurée sur des rencontres réglées les fait varier.
18. Combinaisons et simulateur : code pur dans `supabase/functions/_shared/combos/` (alias `@combos`), partagé par l'Edge Function `combinator` et la démo. Seuls les marchés décidés par le score final sont combinables ; probabilité jointe exacte dans une rencontre, indépendance entre rencontres ; sélections incompatibles refusées, redondantes écartées du générateur. Cote combinée et espérance uniquement si chaque sélection est cotée et sans rencontre en double. Le quota est consommé après validation de la requête, jamais pour une requête refusée. Les scénarios hypothétiques ne sont jamais enregistrés.

## Design
- Sombre par défaut ; tokens dans `src/index.css` et `tailwind.config.ts`.
- Motif central : barre 1X2 (`ProbabilityBar`). Couleurs modèles : GPT bleu, Claude orange, DeepSeek cyan, statistique ardoise.
- Chiffres en `tabular-nums` (classe `tabular`), formats français (`src/lib/format.ts`).
