# GermySoft-Predict

**Analyser. Anticiper. Décider.**

Plateforme d'intelligence artificielle et de prédiction sportive éditée par **GermySoft-Technology**.

> Les probabilités affichées sont des estimations statistiques, jamais des certitudes. Parier comporte un risque de perte et aucun gain n'est garanti. GermySoft-Predict ne place aucun pari. Réservé aux personnes majeures.

## État du projet

| Phase | Contenu | État |
| ----- | ------- | ---- |
| 1 | Identité graphique, navigation, page de connexion, Dashboard | ✅ Livrée |
| 2 | Supabase : authentification, rôles, offres et quotas, schéma, RLS, jeu responsable | ✅ Livrée |
| 3 | Fournisseurs de données sportives (API-Football, Sportmonks, football-data.org, The Odds API), synchronisation planifiée | ✅ Livrée |
| 4 | Moteur statistique : Poisson bayésien, Dixon-Coles, Elo, régression logistique, gradient boosting, validation hors échantillon, calibration, Monte-Carlo | ✅ Livrée |
| 5 | GermySoft AI Orchestrator : OpenAI, Claude et DeepSeek en parallèle, sortie JSON stricte validée, tolérance aux pannes, quotas, journal des appels | ✅ Livrée |
| 6 | Consensus : moyenne pondérée par la performance mesurée (appariée au moteur, rétrécie vers des poids égaux), médiane, écart, désaccord, divergences expliquées, prédictions de consensus immuables | ✅ Livrée |
| 7 | Générateur de combinaisons (exhaustif ou optimisé, 2 à 8 sélections, corrélations exactes d'une même rencontre) et simulateur Monte-Carlo (10 000 à 100 000 tirages, scénarios hypothétiques) | ✅ Livrée |
| 8 | Value Bets, Live et notifications | ⏭️ Suivante |
| 9 – 11 | Historique, administration complète, tests | Planifiées |

Voir [docs/ROADMAP.md](docs/ROADMAP.md) et [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Démarrage

```bash
npm install
cp .env.example .env.local   # facultatif en Phase 1
npm run dev                  # http://localhost:8080
```

L'application se connecte au projet Supabase **GermySoftPredict** (URL et clé *publishable* publiques dans `src/config/supabase.public.ts`, remplaçables par `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`). Un **mode démonstration** reste disponible : toutes ses données sont fictives et signalées comme telles.

| Commande | Rôle |
| -------- | ---- |
| `npm run dev` | Serveur de développement |
| `npm run build` | Build de production (`dist/`) |
| `npm run build:preview` | Build statique autonome (chemins relatifs + routage par hash) |
| `npm test` | 176 tests unitaires : moteur statistique, orchestrateur IA, consensus, combinaisons et simulateur, adaptateurs fournisseurs, conversions (Vitest) |
| `npm run test:db` | 286 tests du schéma SQL, des RLS, des imports, du moteur, de l'orchestrateur IA, du consensus et des combinaisons (Postgres embarqué) |
| `npm run lint` / `npm run typecheck` | Qualité du code |

## Activer les IA (Phase 5)

1. Supabase › Edge Functions › Secrets : ajouter `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` et/ou `DEEPSEEK_API_KEY` (une seule suffit).
2. Administration › Intelligence artificielle : choisir le modèle, activer le fournisseur, cliquer « Tester la connexion » (liste des modèles, aucun jeton consommé). Le statut « Connecté » n'apparaît qu'après ce test réussi ou une analyse réelle.
3. Facultatif : saisir les tarifs du fournisseur (USD par million de jetons) pour que le coût de chaque appel soit calculé ; activer les analyses automatiques (désactivées par défaut).
4. Les utilisateurs Starter et plus lancent une analyse depuis la page **Prédictions IA** (quota journalier de leur offre, rendu si aucune IA ne répond).

## Consensus (Phase 6)

Calculé automatiquement par la base après chaque exécution du moteur et chaque analyse IA : il faut le moteur statistique (validé) et au moins une IA. Les poids restent égaux tant qu'une IA n'a pas 30 rencontres réglées analysées en même temps que le moteur ; ensuite ils suivent l'écart de log loss mesuré, rétréci vers zéro. Réglages et recalcul : Administration › IA et consensus. Page **Consensus IA** réservée aux offres Premium et Expert.

## Combinaisons et simulateur (Phase 7)

Les probabilités viennent de la matrice des scores publiée par le moteur : exactes pour plusieurs sélections d'une même rencontre (corrélations comprises), produit entre rencontres différentes. La cote d'un combiné et son espérance ne sont calculées que si chaque sélection est cotée et qu'aucune rencontre n'apparaît deux fois ; aucune cote n'est inventée. Le calcul passe par l'Edge Function `combinator` (quota journalier de l'offre, consommé seulement après validation) ; l'évaluation exacte d'une combinaison composée à la main est gratuite. Les combinaisons enregistrées sont privées et comptent dans la limite de favoris. Aucun pari n'est placé.

## Pile technique

React 18, TypeScript (strict), Vite 6, Tailwind CSS 3 (conventions shadcn/ui), Radix UI, Lucide, Recharts, TanStack Query, React Router 6, Supabase JS, police Geist embarquée.

## Règles non négociables

1. **Aucune clé secrète dans le frontend.** Clés OpenAI, Anthropic, DeepSeek, API-Football, Sportmonks, The Odds API, football-data.org : uniquement dans **Supabase Secrets**, utilisées par les Edge Functions.
2. **Aucune donnée inventée.** Une statistique absente de la source reste absente ; un fournisseur non testé n'est jamais affiché « Connecté ».
3. **Démo clairement identifiée.** Bandeau permanent, badges « Démo », équipes fictives.
4. **Aucune promesse de gain**, aucun placement automatique de pari.
