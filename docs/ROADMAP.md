# Feuille de route

## ✅ Phase 1 — Identité, navigation, Dashboard
- Thème sombre par défaut + mode clair, police Geist, palette du cahier des charges, logo original.
- Sidebar fixe/rétractable (tiroir sur mobile), barre supérieure (recherche Ctrl K, notifications, profil).
- 18 menus routés ; « Administration » réservée au rôle admin.
- Page de connexion (Supabase Auth prête, « Configuration requise » si absente) + mode démo.
- Dashboard : programme du jour en frise horaire, indicateurs, prochains matchs filtrables, statut des IA, qualité des données, consensus, répartition par championnat, performance historique, variations de cotes, dernières analyses, fiche match détaillée.
- Matchs du jour opérationnel ; autres modules : fiche honnête (dépendances + phase).
- Noyau statistique testé (14 tests).

## ⏭️ Phase 2 — Supabase
- Projet Supabase, schéma : `profiles`, `roles`, `subscriptions`, `sports`, `competitions`, `teams`, `matches`, `odds_snapshots`, `predictions` (immuable), `model_estimates`, `analysis_runs`, `provider_status`, `favorites`, `notifications`, `audit_logs`, `responsible_gaming_limits`.
- RLS sur toutes les tables, rôles Visiteur → Administrateur, quotas côté serveur.
- Inscription, connexion, réinitialisation du mot de passe, profil, favoris.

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
