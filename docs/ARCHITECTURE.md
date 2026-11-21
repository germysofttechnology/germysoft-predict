# Architecture — GermySoft-Predict

## Vue d'ensemble

```
┌──────────────────────────── Navigateur (React) ────────────────────────────┐
│  Pages ─► hooks (TanStack Query) ─► DataSource ─┬─► DemoDataSource (fictif)│
│                                                 └─► LiveDataSource         │
└─────────────────────────────────────────────────────────┬──────────────────┘
                                                          │ clé anon + JWT
┌──────────────────────────────── Supabase ───────────────▼──────────────────┐
│  Auth · Postgres (RLS) · Storage · Realtime                                 │
│  Edge Functions (secrets côté serveur uniquement) :                         │
│   • sports-sync       ← API-Football / Sportmonks / football-data.org       │
│   • odds-sync         ← The Odds API                                        │
│   • stats-engine      Poisson, Dixon-Coles, Elo, Monte-Carlo, calibration   │
│   • ai-orchestrator   OpenAI Responses · Anthropic Messages · DeepSeek      │
│   • ai-health         tests de connexion réels → statut des fournisseurs    │
│   • settle-predictions  règlement après résultats officiels                 │
│  pg_cron / files d'attente : traitements lourds asynchrones                 │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Arborescence `src/`

| Dossier | Rôle |
| ------- | ---- |
| `config/` | Variables publiques (`env.ts`), navigation (18 menus), feuille de route, marque |
| `types/domain.ts` | Modèle de domaine multi-sports (matchs, qualité des données, estimations, consensus, cotes, statuts) |
| `lib/stats/` | Noyau mathématique pur et testé : Poisson, cotes (marge, sans marge, EV), Brier/log loss, consensus, RNG déterministe |
| `services/data/` | Contrat `DataSource` + implémentations démo et live ; garde-fou `enforceHonestStatus` |
| `services/demo/` | Catalogue d'équipes **fictives** et générateur de journée cohérent |
| `services/supabase/` | Client public (null si non configuré) |
| `providers/` | Thème, authentification (Supabase ou démo), source de données |
| `components/` | `ui/` (primitives), `brand/` (logo, barre 1X2), `layout/`, `dashboard/`, `match/`, `common/` |
| `pages/` | Connexion, Dashboard, Matchs du jour, fiches modules, 404 |

## Principes

- **Sources interchangeables** : l'interface ne connaît que `DataSource`. Passer de la démo aux données réelles ne touche aucun composant.
- **`SetupRequired` plutôt que simulation** : si une dépendance manque, la source live renvoie la liste des étapes de configuration, affichée telle quelle.
- **Statut IA honnête** : l'état `connected` exige un horodatage de test (`lastCheckedAt`) produit par l'Edge Function `ai-health`. Sinon il est rétrogradé automatiquement.
- **Multi-sports** : chaque sport aura ses marchés, modèles et règles (`SportId`). Les modèles football ne s'appliquent pas au basket ou au tennis.
- **Traçabilité** (Phase 9) : prédiction enregistrée avant le coup d'envoi, immuable (trigger Postgres interdisant l'UPDATE des champs de prédiction), réglée ensuite.

## Données de démonstration

Les probabilités de démo ne sont pas tirées au hasard : elles sont **calculées** par le modèle de Poisson à partir des forces des équipes fictives. Les cotes sont simulées avec une marge de 4,5 à 7,5 %, l'EV est calculée avec la formule officielle `EV = p × cote − 1`. Les valeurs « GPT / Claude / DeepSeek » de la démo sont des perturbations de l'estimation statistique, explicitement signalées : **aucune IA n'est appelée en démo**. Le backtest de démo calcule de vrais scores de Brier, mais sur des matchs simulés.

## Base de données (Phase 2)

| Domaine | Tables |
| ------- | ------ |
| Comptes | `profiles`, `user_roles`, `plans`, `subscriptions`, `usage_counters`, `responsible_gaming`, `audit_logs` |
| Référentiel | `sports`, `markets`, `competitions`, `teams`, `matches`, `match_stats` |
| Marché et analyses | `odds_snapshots`, `analysis_runs`, `model_estimates`, `predictions` |
| Exploitation | `provider_status`, `sync_runs`, `favorites`, `notifications` |

Fonctions appelables par le client (RPC) : `get_my_account`, `consume_quota`, `admin_set_plan`, `admin_set_staff_role` (ces deux dernières vérifient le rôle administrateur et journalisent). Fonctions internes (`private`) : `is_admin`, `plan_at_least`, `current_plan`, `is_self_excluded`, `_has_role`, `_plan_of`.

Écritures sur le référentiel, les cotes, les analyses et les prédictions : réservées aux Edge Functions (`service_role`).

## Synchronisation des données (Phase 3)

```
pg_cron ──(x-cron-secret)──► sports-sync ──► fournisseur (clé : Supabase Secrets)
admin   ──(JWT + rôle admin)─┘     │
                                   ├─► ingest_fixtures / ingest_standings / ingest_odds (SQL, service_role)
                                   ├─► refresh_data_quality (calcul à partir des données présentes)
                                   └─► provider_status (connecté seulement après appel réel) + sync_runs
```

## Sécurité

- Seules l'URL Supabase et la clé *publishable* sont exposées au navigateur (par conception : la sécurité repose sur RLS).
- Le contrôle de rôle côté interface (`RequireRole`) est un confort d'affichage ; la protection réelle repose sur RLS, les droits par colonne et la vérification du rôle dans les fonctions SQL et Edge Functions.
- Quotas par formule appliqués côté serveur.
