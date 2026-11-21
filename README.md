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
| 5 | Intégration OpenAI, Claude et DeepSeek | ⏭️ Suivante |
| 6 – 11 | Consensus, combinaisons, Value Bets, historique, administration complète, tests | Planifiées |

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
| `npm test` | 68 tests unitaires : moteur statistique, adaptateurs fournisseurs, conversions (Vitest) |
| `npm run test:db` | 131 tests du schéma SQL, des RLS, des imports et du moteur (Postgres embarqué) |
| `npm run lint` / `npm run typecheck` | Qualité du code |

## Pile technique

React 18, TypeScript (strict), Vite 6, Tailwind CSS 3 (conventions shadcn/ui), Radix UI, Lucide, Recharts, TanStack Query, React Router 6, Supabase JS, police Geist embarquée.

## Règles non négociables

1. **Aucune clé secrète dans le frontend.** Clés OpenAI, Anthropic, DeepSeek, API-Football, Sportmonks, The Odds API, football-data.org : uniquement dans **Supabase Secrets**, utilisées par les Edge Functions.
2. **Aucune donnée inventée.** Une statistique absente de la source reste absente ; un fournisseur non testé n'est jamais affiché « Connecté ».
3. **Démo clairement identifiée.** Bandeau permanent, badges « Démo », équipes fictives.
4. **Aucune promesse de gain**, aucun placement automatique de pari.
