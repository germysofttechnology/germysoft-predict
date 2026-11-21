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

## Phases 3 → 11
3. Fournisseurs sportifs (adaptateurs API-Football, Sportmonks, football-data.org, The Odds API), synchronisation, cache, horodatage.
4. Moteur statistique serveur : Poisson, Dixon-Coles, Elo, régression logistique, gradient boosting, Monte-Carlo (10k/50k/100k), calibration, bayésien.
5. GermySoft AI Orchestrator : trois agents, sortie JSON validée par schéma strict, tolérance aux pannes.
6. Consensus : moyenne pondérée par performance hors échantillon, médiane, écart, désaccord expliqué.
7. Générateur de combinaisons (exhaustif / optimisé, corrélations) et simulateur.
8. Value Bets, Live (si fournisseur compatible), notifications.
9. Historique immuable, Prediction Autopsy, Performance Lab (Brier, log loss, calibration, ROI, CLV, IC).
10. Administration, monétisation, jeu responsable (limites, auto-exclusion), mentions légales.
11. Tests fonctionnels, sécurité, optimisation.
