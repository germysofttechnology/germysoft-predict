# Feuille de route

## ✅ Phase 1 — Identité, navigation, Dashboard
- Thème sombre par défaut + mode clair, police Geist, palette du cahier des charges, logo original.
- Sidebar fixe/rétractable (tiroir sur mobile), barre supérieure (recherche Ctrl K, notifications, profil).
- 18 menus routés ; « Administration » réservée au rôle admin.
- Page de connexion (Supabase Auth prête, « Configuration requise » si absente) + mode démo.
- Dashboard : programme du jour en frise horaire, indicateurs, prochains matchs filtrables, statut des IA, qualité des données, consensus, répartition par championnat, performance historique, variations de cotes, dernières analyses, fiche match détaillée.
- Matchs du jour opérationnel ; autres modules : fiche honnête (dépendances + phase).
- Noyau statistique testé (14 tests).

## ✅ Phase 2 — Supabase
- Projet `GermySoftPredict` (eu-west-1), 5 migrations versionnées dans `supabase/migrations/`.
- 21 tables, RLS partout, fonctions d'autorisation dans un schéma `private` non exposé.
- Rôles : Visiteur (non connecté), Free, Starter, Premium, Expert (offres) + Administrateur (rôle séparé, non auto-attribuable).
- Quotas journaliers appliqués côté serveur (`consume_quota`), plafond de favoris par trigger.
- Prédictions immuables : enregistrement avant le coup d'envoi uniquement, champs figés, règlement unique, suppression interdite.
- Statut fournisseur « connecté » impossible sans test horodaté ; aucune clé secrète stockable en base.
- Jeu responsable : rappels de temps, limite quotidienne, auto-exclusion irréversible jusqu'à son terme.
- Frontend : inscription (18+, conditions), connexion, mot de passe oublié, profil, paramètres, favoris, offres et consommation, notifications, administration (utilisateurs, offres, rôles, santé des services, audit).
- Tests : 62 tests SQL/RLS + 22 vérifications navigateur.

## ✅ Phase 3 — Données sportives
- Edge Function `sports-sync` (Deno) : tâches `health`, `map-competitions`, `fixtures`, `results`, `standings`, `odds`.
- Adaptateurs testés : API-Football v3, football-data.org v4, Sportmonks v3 (sans classements), The Odds API v4.
- Import atomique en SQL (`ingest_fixtures`, `ingest_standings`, `ingest_odds`), correspondances fournisseur ↔ entité (`external_refs`), un seul fournisseur sportif actif.
- Qualité des données calculée en base à partir des données réellement présentes (classement, forme, confrontations, domicile/extérieur, cotes, stats, absences, compositions).
- Statut « connecté » uniquement après un appel réel ; clés lues dans les secrets Supabase.
- Planification pg_cron (secret généré en base) : calendrier quotidien, classements quotidiens, résultats horaires, cotes quotidiennes. Sans effet tant qu'aucun fournisseur n'est activé.
- Interface : matchs réels, scores, probabilités implicites du marché (étiquetées), page Tous les matchs + classement, administration Données sportives (test, activation, synchronisation, correspondances, historique).

## ✅ Phase 4 — Moteur statistique
- Moteur pur partagé (`supabase/functions/_shared/engine/`) : Poisson bayésien, Dixon-Coles, Elo, régression logistique ordinale, gradient boosting, calibration par température, Monte-Carlo 10k/50k/100k avec incertitude sur les paramètres.
- Pipeline : contrôle qualité → indicateurs sans fuite → validation chronologique → ensemble pondéré hors échantillon → calibration → marchés → simulations → incertitude.
- Publication seulement si le moteur bat la référence en validation et si les équipes ont assez de matchs ; motif affiché sinon.
- Edge Function `stats-engine` (déployée), RPC `engine_training_data` / `ingest_engine_run`, tables `engine_models`, `engine_runs`, `engine_outputs`, prédictions immuables dédupliquées, exécutions planifiées 3 fois par jour.
- Import de l'historique des saisons (`sports-sync` › `history`) pour l'apprentissage.
- Interface : probabilités réelles dans le Dashboard, page Analyse approfondie (modèles, matrice des scores, marchés, simulation, validation), onglet Administration › Moteur statistique ; démo calculée par le vrai moteur sur un historique fictif.

## ✅ Phase 5 — GermySoft AI Orchestrator
- Edge Function `ai-orchestrator` (déployée) : OpenAI (Responses API, sortie structurée stricte), Anthropic (Messages API, `output_config` json_schema), DeepSeek (mode json) interrogés en parallèle avec le même contexte.
- Contexte construit uniquement en base (`ai_match_context`) : rencontre, dernière sortie du moteur, classement, forme, bilans domicile/extérieur, confrontations, cotes sans marge, qualité des données ; les rubriques absentes sont listées pour que les IA ne les inventent pas.
- Validation de chaque réponse : schéma JSON strict, somme 1X2, plafond de 95 %, facteurs et synthèse obligatoires, rejet des formulations de certitude ; une nouvelle tentative avec l'erreur renvoyée au modèle, limite de jetons relevée après une troncature, pause après une limite de débit ; délai par appel et budget global.
- Tolérance aux pannes : une IA en échec n'empêche pas les autres ; états des fournisseurs mis à jour seulement par une réponse réelle (test de connexion par liste des modèles, ou analyse).
- Réservation atomique (`ai_begin_analysis`) : cache partagé, verrou par rencontre, quota journalier de l'offre ; quota rendu si aucune IA ne répond ; analyses interrompues clôturées.
- Stockage : `ai_outputs` (analyses validées, Starter+), `model_estimates` (1X2, plus/moins 2,5, les deux marquent), `ai_calls` (journal détaillé : tentatives, latence, jetons, coût calculé depuis les tarifs saisis), `app_settings`.
- Tâches planifiées : test de connexion quotidien ; analyses automatiques désactivées par défaut, plafonnées par exécution.
- Interface : page Prédictions IA (comparaison moteur / IA / marché, écart en points, cartes détaillées, quota restant), estimations IA dans le Dashboard et la fiche match, onglet Administration › Intelligence artificielle ; démo avec exemples fictifs signalés.

## ✅ Phase 6 — Consensus des modèles
- Méthode : moyenne pondérée (pas de vote majoritaire), médiane, écart max − min, écart-type, indice de désaccord (écart-type maximal en points), confiance (désaccord, incertitude du moteur, nombre de sources), divergences d'au moins 8 points expliquées par les facteurs avancés par l'IA concernée, comparaison au marché sans marge.
- Poids : écart de log loss de chaque IA au moteur sur les mêmes rencontres réglées, rétréci n/(n + 50), ignoré sous 30 rencontres ; poids ∝ exp(−écart / 0,05), plancher de 5 %. Sans historique : poids égaux, affichés comme tels.
- Conditions : moteur statistique publié (validé hors échantillon) et au moins une IA ; sinon motif explicite.
- Calcul en base (`private.consensus_compute`), déclenché après chaque exécution du moteur et chaque analyse IA, isolé (une erreur n'annule jamais l'enregistrement du moteur ou des IA) ; même méthode en TypeScript pour la démo, vérifiée sur des cas communs.
- Stockage : `consensus_outputs` (vue `latest_consensus`, Premium+), `source_performance` (log loss, Brier, écart apparié ; recalcul nocturne), prédictions de consensus immuables (`predictions.kind = 'consensus'`, nouveau jeu si le 1X2 bouge d'au moins 2 points ou si les sources changent), visibles des offres Premium et plus.
- Interface : page Consensus IA (méthode et poids, sources, dispersion, marché, divergences), consensus réel dans le tableau de bord et la fiche match, réglages et recalcul dans Administration › IA et consensus ; démo calculée par le vrai algorithme.

## ✅ Phase 7 — Générateur de combinaisons et simulateur
- Module partagé `_shared/combos` : marchés décidés par le score final (1X2, double chance, plus/moins 0,5 à 4,5, les deux marquent, buts par équipe, score exact), probabilités lues sur la matrice des scores publiée par le moteur.
- Corrélations : probabilité jointe exacte pour plusieurs sélections d'une même rencontre ; relations détectées (incompatibles, redondantes, corrélation positive, négative ou faible avec le rapport P(A∩B)/(P(A)·P(B))) ; indépendance supposée entre rencontres, et dite.
- Générateur : 2 à 8 sélections, jusqu'à 20 rencontres, mode exhaustif (jusqu'à 150 000 combinaisons, élagage sûr par probabilité) ou optimisé (faisceau de 250 par taille, diversifié probabilité / probabilité × cote), objectifs probabilité, espérance ou cote visée, probabilités minimale et maximale par sélection, probabilité minimale de la combinaison, même rencontre facultative.
- Cotes : dernière cote de chaque bookmaker, meilleure cote retenue, probabilité sans marge si toutes les issues sont cotées ; cote combinée et espérance seulement si chaque sélection est cotée, sans rencontre en double ; avertissement quand les meilleures cotes viennent de bookmakers différents.
- Simulateur : Monte-Carlo reproductible (graine), 10 000 / 50 000 / 100 000 tirages selon l'offre, intervalle de Wilson à 95 %, fréquence de chaque sélection, distribution du nombre de sélections gagnantes, comparaison à la probabilité exacte ; scénarios hypothétiques par inclinaison de la matrice (intensité offensive ×0,70 à ×1,30), signalés et jamais enregistrés.
- Serveur : Edge Function `combinator` (utilisateur connecté), `combinator_inputs` et `combinator_reserve` (service uniquement, quotas `combinations_per_day` / `simulations_per_day`, tirages plafonnés par l'offre), `saved_combinations` privées liées aux favoris (limite de l'offre, suppression dans les deux sens).
- Interface : pages Générateur de combinaisons et Simulateur (compositeur manuel avec évaluation exacte gratuite, scénarios, histogramme), combinaisons enregistrées, lien depuis les favoris ; démo calculée dans le navigateur, uniquement avec les cotes 1X2 fictives existantes.

## Phases 8 → 11
8. Value Bets, Live (si fournisseur compatible), notifications.
9. Historique immuable, Prediction Autopsy, Performance Lab (Brier, log loss, calibration, ROI, CLV, IC).
10. Administration, monétisation, jeu responsable (limites, auto-exclusion), mentions légales.
11. Tests fonctionnels, sécurité, optimisation.
