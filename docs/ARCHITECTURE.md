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
│   • stats-engine      moteur statistique (déployé, voir ci-dessous)         │
│   • ai-orchestrator   OpenAI · Claude · DeepSeek (déployé) + tests de       │
│                       connexion réels → statut des fournisseurs             │
│   • combinator        générateur de combinaisons et simulateur (déployé)    │
│   • notify-email      notifications par e-mail via Resend (déployé)         │
│   • payments          paiement CinetPay / Paystack, notifications signées   │
│   • account           suppression du compte par son titulaire               │
│  Règlement des prédictions : en SQL (déclencheur + pg_cron, Phase 9)        │
│  pg_cron / files d'attente : traitements lourds asynchrones                 │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Arborescence `src/`

| Dossier | Rôle |
| ------- | ---- |
| `config/` | Variables publiques (`env.ts`), navigation (18 menus), feuille de route, marque |
| `types/domain.ts` | Modèle de domaine multi-sports (matchs, qualité des données, estimations, consensus, cotes, statuts) |
| `types/ai.ts` | Analyses des IA (contenu validé, réussite / échec par fournisseur, résultat d'une demande) |
| `types/consensus.ts` | Consensus (entrées, poids, dispersion, divergences), performance des sources, réglages |
| `types/value.ts`, `types/live.ts` | Value bets (signal, avertissements, première détection) ; tableau du direct (minute, phase, score) |
| `types/history.ts` | Historique (rencontre, prédictions réglées, état, filtres, pagination) |
| `services/billing.ts` | Devis, paiement (Edge Function `payments`), commandes, reçus, informations publiques et légales |
| `lib/stats/` | Outils mathématiques de l'interface : cotes (marge, sans marge, EV), Brier/log loss, consensus, value bets (copie de la détection SQL), estimation en direct, règlement et cote de clôture (copie SQL), statistiques du Performance Lab (agrégation, intervalles, calibration, verdicts), autopsie, RNG déterministe |
| `@engine` → `supabase/functions/_shared/engine/` | Moteur statistique pur, partagé entre l'Edge Function et le navigateur (démo) |
| `@combos` → `supabase/functions/_shared/combos/` | Combinaisons (sélections, corrélations, générateur) et simulateur Monte-Carlo, partagés entre l'Edge Function `combinator` et la démo |
| `services/data/` | Contrat `DataSource` + implémentations démo et live (`historyLive.ts` : historique, autopsie, Performance Lab) ; garde-fou `enforceHonestStatus` |
| `services/demo/` | Catalogue d'équipes **fictives**, générateur de journée cohérent, historique de six semaines prédit par le vrai moteur dans un Web Worker (`historyWorker.ts`, repli sur le fil principal) |
| `services/supabase/` | Client public (null si non configuré) |
| `providers/` | Thème, authentification (Supabase ou démo), source de données |
| `components/` | `ui/` (primitives), `brand/` (logo, barre 1X2), `layout/`, `dashboard/`, `match/`, `combos/`, `history/` (autopsie), `admin/` (dont le règlement, les offres et paiements, les paramètres et la fiche utilisateur), `common/` (dont le bouton Suivre) |
| `hooks/` | Requêtes TanStack Query (`useData`), notifications en temps réel (`useNotificationsRealtime`) |
| `pages/` | Connexion, Dashboard, Matchs du jour, Tous les matchs, Prédictions IA, Consensus IA, Analyse approfondie, Générateur de combinaisons, Value Bets, Simulateur, Matchs en direct, Historique, Performance Lab, Notifications, compte, abonnements et reçu, pages légales publiques, administration, fiches modules, 404 |

## Principes

- **Sources interchangeables** : l'interface ne connaît que `DataSource`. Passer de la démo aux données réelles ne touche aucun composant.
- **`SetupRequired` plutôt que simulation** : si une dépendance manque, la source live renvoie la liste des étapes de configuration, affichée telle quelle.
- **Statut IA honnête** : l'état `connected` exige un horodatage de test (`lastCheckedAt`) produit par l'Edge Function `ai-health`. Sinon il est rétrogradé automatiquement.
- **Multi-sports** : chaque sport aura ses marchés, modèles et règles (`SportId`). Les modèles football ne s'appliquent pas au basket ou au tennis.
- **Traçabilité** : prédiction enregistrée avant le coup d'envoi, immuable (trigger Postgres interdisant l'UPDATE des champs de prédiction), réglée automatiquement ensuite ; un règlement définitif ne change plus (Phase 9).

## Données de démonstration

Les probabilités de démo ne sont pas tirées au hasard : le **vrai moteur statistique** est exécuté dans le navigateur sur un historique fictif (plusieurs saisons simulées à partir des forces des équipes du catalogue), avec la même validation et la même mise en forme que la production. Certaines rencontres ne sont pas publiées quand la validation échoue : c'est le comportement réel du moteur. Les cotes sont simulées avec une marge de 4,5 à 7,5 %, l'EV est calculée avec la formule officielle `EV = p × cote − 1`. Les valeurs « GPT / Claude / DeepSeek » de la démo sont des perturbations de l'estimation statistique, explicitement signalées : **aucune IA n'est appelée en démo**. Le backtest de démo calcule de vrais scores de Brier, mais sur des matchs simulés.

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

## Moteur statistique (Phase 4)

Code pur TypeScript dans `supabase/functions/_shared/engine/`, exécuté par l'Edge Function `stats-engine` (une requête par compétition, sous la limite de 2 s de CPU) et, en démo, dans le navigateur.

| Étape | Méthode |
| ----- | ------- |
| Contrôle qualité | Doublons, scores invalides, matchs futurs, équipes identiques : écartés et comptés |
| Indicateurs | Elo chronologique (écart de buts, régression inter-saisons), forme récente — toujours calculés **avant** chaque match |
| Modèles | Poisson bayésien (a priori Gamma, demi-vie), Dixon-Coles (ρ par vraisemblance profilée), Elo + régression logistique ordinale, gradient boosting (souches, arrêt précoce, activé à partir de 400 échantillons) |
| Validation | Fenêtres glissantes chronologiques sur les 20 % les plus récents, réentraînement avant chaque fenêtre ; log loss et Brier contre la référence « fréquences de base » |
| Ensemble | Poids appris hors échantillon (les fréquences de base font partie du mélange), calibration par température, score de l'ensemble en validation croisée |
| Publication | Uniquement si l'ensemble bat la référence et si chaque équipe a assez de matchs ; sinon motif explicite |
| Marchés | 1X2, double chance, remboursé si nul, plus/moins 0,5 à 4,5, les deux marquent, buts par équipe, scores exacts — rien qui exige des données non utilisées (corners, cartons, mi-temps) |
| Monte-Carlo | 10 000 / 50 000 / 100 000 tirages, forces tirées dans leur loi a posteriori ; erreur standard et intervalles à 90 % publiés |
| Incertitude | Faible / modérée / élevée selon l'historique, le désaccord des modèles, la largeur des intervalles et la qualité des données |

Extensibilité : un modèle entraîné ailleurs s'ajoute au registre `engine_models` (`kind = 'trained'`, coefficients dans `parameters`) ; il est validé comme les autres avant d'entrer dans l'ensemble.

Stockage : `engine_runs` (qualité, validation, paramètres), `engine_outputs` (sortie complète par rencontre, vue `latest_engine_outputs`), `model_estimates` (1X2 de chaque sous-modèle) et `predictions` immuables (nouveau jeu seulement si le 1X2 bouge d'au moins 2 points).

## GermySoft AI Orchestrator (Phase 5)

```
Utilisateur Starter+ ─► ai-orchestrator (JWT) ─► ai_begin_analysis : cache · verrou · quota
                                              ─► ai_match_context : données en base uniquement
                                              ─► OpenAI ∥ Claude ∥ DeepSeek (délai, 1 nouvelle tentative)
                                              ─► validateAnalysis : schéma strict + contrôles métier
                                              ─► ai_finish_analysis : ai_outputs · model_estimates · ai_calls
                                                 état des fournisseurs · quota rendu si tout échoue
```

| Élément | Rôle |
| ------- | ---- |
| `lib/schema.ts` | Schéma JSON commun (compatible sorties strictes OpenAI et Anthropic), validation : somme 1X2, plafond 95 %, facteurs, synthèse, formulations de certitude interdites |
| `lib/prompt.ts` | Consignes (n'utiliser que le contexte, lister ce qui manque, justifier tout écart au moteur), version `PROMPT_VERSION` |
| `lib/providers.ts` | Adaptateurs Responses API, Messages API, chat/completions DeepSeek ; erreurs typées ; test de connexion par liste des modèles |
| `lib/orchestrate.ts` | Exécution parallèle, budget de temps, nouvelle tentative ciblée, coût calculé depuis les tarifs saisis |
| `lib/context.ts` | Mise en forme du contexte, synthèse des cotes sans marge, rubriques indisponibles, messages d'erreur destinés aux utilisateurs |

Les IA ne fournissent qu'une estimation parmi d'autres : aucune prédiction (`predictions`) n'est créée à partir d'elles avant le consensus (Phase 6).

## Consensus (Phase 6)

```
engine_outputs (insert) ─┐
analysis_runs IA terminée ┴─► private.refresh_consensus(match)
                               ├─ entrées : dernière sortie publiée du moteur + dernière analyse réussie de chaque IA
                               ├─ poids : source_performance (écart de log loss apparié au moteur, rétréci)
                               ├─ private.consensus_compute → consensus_outputs (si les estimations ont changé)
                               └─ prédictions de consensus immuables (1X2, plus/moins 2,5, les deux marquent)
pg_cron 03:35 UTC ─► private.run_consensus_maintenance : performance puis rencontres à venir
```

| Mesure | Définition |
| ------ | ---------- |
| Poids | exp(−Δ̃ / τ) normalisé, plancher puis renormalisation ; Δ̃ = n/(n + k) × (log loss source − log loss moteur), 0 sous le minimum de rencontres |
| Indice de désaccord | Écart-type maximal entre sources sur les trois issues, en points : < 3 faible, < 6 modéré, sinon élevé |
| Confiance | Faible si désaccord élevé ou incertitude du moteur élevée ; élevée si désaccord faible, moteur sûr et au moins 3 sources ; modérée sinon |
| Divergence | Source à au moins 8 points du consensus sur une issue, accompagnée de ses deux premiers facteurs |

## Combinaisons et simulateur (Phase 7)

```
Navigateur ──► Edge Function combinator (JWT utilisateur)
                ├─ validation (parseGenerate / parseSimulate)
                ├─ combinator_inputs : matrice publiée du moteur + dernières cotes (rencontres à venir)
                ├─ contrôle de la combinaison (sélections incompatibles, rencontre sans estimation)
                ├─ combinator_reserve : quota de l'offre, plafond de tirages
                └─ _shared/combos : generate (exhaustif / faisceau) ou simulate (Monte-Carlo, Wilson)
saved_combinations ◄─ save_combination (RPC) ─► favorites (limite de l'offre)
```

| Mesure | Définition |
| ------ | ---------- |
| Probabilité | Produit, sur les rencontres, de la somme des cases de la matrice où toutes les sélections de la rencontre sont gagnantes |
| Corrélation | Rapport P(A∩B) / (P(A)·P(B)) : > 1,05 positive, < 0,95 négative, sinon faible ; 0 incompatibles ; P(A∩B) = min redondantes |
| Cote juste | 1 / probabilité du modèle |
| Espérance | Probabilité × produit des meilleures cotes − 1, si chaque sélection est cotée et sans rencontre en double |
| Intervalle | Wilson à 95 % sur la fréquence simulée |

## Value bets, direct et notifications (Phase 8)

```
engine_outputs ──(déclencheur)──┐
ingest_odds ──► after_odds_ingest ┼─► refresh_value_signals ─► value_signals (Premium+)
                                  │        └─ notify_value ─► private.notify ─► notifications
                                  └─► check_odds_movement ─────────┘                │
pg_cron 5 min ─► live_sync_due ? ─► sports-sync « live » ─► ingest_fixtures         │ Realtime
                                                         └► ingest_live_state       ▼
matches (statut, score) ──(déclencheur)─► coup d'envoi · but · score final ─► navigateur (toast)
analysis_runs (terminée) ──(déclencheur)─► analyse disponible               │
pg_cron 10 min ─► notify-email ─► email_claim_batch ─► Resend ─► email_mark ┘ (e-mail)
```

| Élément | Règle |
| ------- | ----- |
| Espérance | Probabilité du moteur × meilleure cote − 1, au moins `valueMinEv` (3 % par défaut) |
| Marché sans marge | Moyenne des probabilités sans marge des bookmakers qui cotent toutes les issues |
| Avertissements | Écart moteur − marché > `valueMaxEdge` ; qualité < `valueMinDataQuality` ; incertitude « élevée » ; jamais notifiés |
| Notification de value bet | Nouveau signal sans avertissement, espérance ≥ `valueNotifyMinEv`, offre Premium+, favori rencontre, équipe ou compétition |
| Mouvement de cote | Probabilité 1X2 sans marge déplacée d'au moins `oddsMovePoints` depuis l'ouverture, une alerte par sens et par jour |
| Direct | Appel seulement si un match est en cours ou commence dans 15 minutes, après `intervalMinutes` et sous `dailyBudget` |
| Estimation en direct | Score actuel + Poisson des buts attendus × temps restant / 93 ; indicative, non enregistrée |
| E-mail | Préférence de l'utilisateur, statut Resend « Connecté » requis côté interface ; abandon après 24 h d'attente |

## Historique et Performance Lab (Phase 9)

```
sports-sync ─► ingest_fixtures (statut, score, decided_in, regular_*) ─► matches
matches ──(déclencheur matches_settle, isolé)─► private.settle_match(match)
                                                 ├─ private.regular_score : score à 90 minutes ou motif
                                                 ├─ private.closing_line : dernière cote par bookmaker avant le coup d'envoi
                                                 │     └─ odds_snapshots.is_closing
                                                 ├─ predictions : won / lost / void / unsettled + closing_market_probability
                                                 └─ value_signals : result, closing_odds, closing_market_probability
pg_cron 03:40 UTC ─► private.settle_pending (rattrapage) ─► app_settings.settlement_state
Navigateur ─► get_performance (RLS) ─► statistiques suffisantes ─► finalizePerformance (TS) ─► Performance Lab
```

| Élément | Règle |
| ------- | ----- |
| Score réglementaire | `regular_*` si fourni ; sinon score final si `decided_in = 'regular'` ou championnat sans indication ; sinon `unsettled` avec motif |
| Marchés réglés | 1X2, double chance, remboursé sans nul (nul → `void`), les deux marquent, plus/moins 0,5 à 4,5 ; annulé ou abandonné → `void` |
| Immutabilité | `won` / `lost` / `void` définitifs ; `unsettled` → réglable plus tard, jamais `pending` (gardes sur `predictions` et `value_signals`) |
| Jeu évalué | Dernier jeu de prédictions avant le coup d'envoi par (rencontre, source, marché), complet, une seule issue gagnante ; la double chance est réglée mais pas évaluée (issues non exclusives) |
| Scores | Brier = Σ(p − o)², log loss = −ln p(issue) (p ≥ 1e-12), précision ; marché = probabilité sans marge à la clôture ; référence naïve = fréquences observées |
| Intervalles | 95 % par approximation normale sur l'écart apparié ; Wilson pour la précision ; aucun verdict sous 30 rencontres appariées |
| Calibration | Dix tranches de probabilité, fréquence observée par tranche, ECE pondérée par les effectifs |
| Value bets | Première détection par (rencontre, marché, sélection) ; ROI d'une mise fictive d'une unité à la première cote ; CLV = première cote × probabilité de clôture − 1 ; signaux propres et avertis séparés |
| Autopsie | Rang et probabilité du score réel dans la matrice, surprise (≥ 50 % attendue, ≥ 25 % plausible, ≥ 12 % surprise, sinon grosse surprise), mouvement des cotes, qualité des données, xG si fournis ; aucun facteur non mesuré |

Parité : `supabase/tests/performance_vectors.json` est produit par `aggregatePerformance` (Vitest) et comparé au résultat de `get_performance` sur le même jeu inséré en base (PGlite).

## Paiement et abonnements (Phase 10)

```
Navigateur ─► payment_quote (devis, RLS) ─► « Payer »
Navigateur ─► Edge Function payments {checkout} ─► payment_begin (contrôles, commande) ─► prestataire : page de paiement
                                                                  └─► payment_set_checkout (en attente)
Prestataire ─► payments?provider=… (signature) ─┐
Navigateur ─► payments {confirm}               ├─► API du prestataire (statut, montant, devise) ─► payment_apply (idempotent)
pg_cron */10 ─► payments {reconcile}           ─┘        ├─ private.grant_paid_period : prolongation / nouvelle offre / montée au prorata
                                                          ├─ private.issue_receipt : REC-AAAA-NNNNNN (immuable)
                                                          └─ notification « Paiement reçu » + journal d'audit
pg_cron 04:20 UTC ─► private.run_billing_maintenance : rappels, échéances (retour à Free), commandes expirées, limites différées
```

| Règle | Où |
| ----- | -- |
| Aucune période sans relecture chez le prestataire | `handler.ts` (`verifyAndApply`) puis `payment_apply` |
| Montant et devise identiques à la commande | `payment_apply` (sinon `failed` + `payment.mismatch`) |
| Une seule attribution par commande | verrou de ligne, statut `paid`/`refunded` final |
| Paiement proposé seulement après un test réussi | `payment_begin`, `get_public_settings` |
| Aucun achat en auto-exclusion ou suspension | `private.billing_quote` |
| Retour uniquement vers la page Abonnements de l'application | `buildReturnUrl` |
| Limite assouplie seulement après le délai de réflexion | `rg_set_limits` + déclencheur `guard_self_exclusion` |
| Temps d'utilisation mesuré côté serveur | `rg_heartbeat` (une minute au plus toutes les 50 s) |

## Sécurité

- Seules l'URL Supabase et la clé *publishable* sont exposées au navigateur (par conception : la sécurité repose sur RLS).
- Le contrôle de rôle côté interface (`RequireRole`) est un confort d'affichage ; la protection réelle repose sur RLS, les droits par colonne et la vérification du rôle dans les fonctions SQL et Edge Functions.
- Quotas par formule appliqués côté serveur.
- Clés des IA lues uniquement par `ai-orchestrator` dans Supabase Secrets, jamais renvoyées ni journalisées ; l'identité du demandeur d'une analyse n'est pas lisible par les autres utilisateurs (droit de colonne retiré sur `analysis_runs.requested_by`).
