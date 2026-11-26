# Supabase — projet GermySoftPredict (`ndedvbemwwksrzvdsqzy`, eu-west-1)

## Contenu
- `migrations/` — schéma versionné, déjà appliqué sur le projet :
  1. `identity_roles_plans` — profils, rôles, offres, quotas, jeu responsable, audit
  2. `sports_predictions_providers` — référentiel multi-sports, cotes, analyses, prédictions immuables, fournisseurs, favoris, notifications
  3. `reference_data` — sports, marchés, compétitions, offres, fournisseurs (aucun match ni cote)
  4. `harden_function_exposure` — fonctions internes dans le schéma `private`, index
  5. `profile_email` — e-mail recopié dans le profil
  6. `sports_data_ingestion` — correspondances, classements, contexte de match, imports, qualité des données
  7. `cron_secret` — secret des tâches planifiées (généré en base)
  8. `schedule_sync_jobs` — pg_cron + pg_net vers `sports-sync`
  9. `tune_sync_cadence` — cadences adaptées aux offres gratuites
  10. `stats_engine` — registre des modèles, exécutions, sorties du moteur, RPC d'entraînement et d'enregistrement, paramètres
  11. `schedule_stats_engine` — exécutions planifiées du moteur (04:15, 10:15, 16:15 UTC) et import nocturne de l'historique
  12. `ai_orchestrator` — sorties des IA, journal des appels, réglages globaux, contexte de match, réservation (cache, verrou, quota), enregistrement, tests de connexion, réglages administrateur
  13. `schedule_ai_orchestrator` — test de connexion quotidien (05:05 UTC) et analyses automatiques (04:50, 10:50, 16:50 UTC, désactivées par défaut)
  14. `consensus` — calcul du consensus, performance des sources, déclencheurs, prédictions de consensus, réglages et recalcul administrateur
  15. `schedule_consensus` — maintenance nocturne du consensus (03:35 UTC)
  16. `combinator` — entrées du générateur, réservation de quota et plafond de tirages, combinaisons enregistrées liées aux favoris
- `tests/rls.test.mjs` — 286 tests exécutés sur un Postgres embarqué (`npm run test:db`), dont la parité SQL / TypeScript du consensus sur `tests/consensus_vectors.json`.
- `functions/sports-sync/` — Edge Function de synchronisation (déployée, `verify_jwt = false`, authentification interne : admin JWT ou secret de tâche planifiée).
- `functions/stats-engine/` — Edge Function du moteur statistique (déployée, même authentification). Le moteur lui-même est dans `functions/_shared/engine/`.
- `functions/ai-orchestrator/` — GermySoft AI Orchestrator (déployé, même authentification ; les utilisateurs connectés peuvent lancer `analyze`, soumis au quota de leur offre).
- `functions/combinator/` — générateur de combinaisons et simulateur (déployé, `verify_jwt = false`, utilisateur connecté uniquement, quotas de l'offre). Le calcul est dans `functions/_shared/combos/`.

Déploiement des fonctions avec la CLI : `supabase functions deploy sports-sync --no-verify-jwt`, `supabase functions deploy stats-engine --no-verify-jwt` et `supabase functions deploy ai-orchestrator --no-verify-jwt`, `supabase functions deploy combinator --no-verify-jwt` (la CLI regroupe `_shared` automatiquement). Les versions en ligne ont été déployées sous forme d'un fichier unique généré par esbuild à partir de ces sources.

## Brancher un fournisseur de données
1. Créer la clé chez le fournisseur choisi.
2. Supabase › Edge Functions › Secrets : ajouter `API_FOOTBALL_KEY`, `FOOTBALL_DATA_TOKEN`, `SPORTMONKS_TOKEN` et/ou `THE_ODDS_API_KEY`.
3. Application › Administration › Données sportives : « Tester la connexion », « Utiliser comme source », « Associer les compétitions », « Synchroniser le calendrier », puis « Importer l'historique » (saison en cours et précédente, nécessaire au moteur : au moins 210 matchs terminés par compétition).
4. Administration › Moteur statistique : « Exécuter » pour une première analyse ; les tâches planifiées prennent ensuite le relais automatiquement.

## Activer les IA
1. Supabase › Edge Functions › Secrets : `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` et/ou `DEEPSEEK_API_KEY`.
2. Application › Administration › Intelligence artificielle : vérifier le modèle, « Activer », puis « Tester la connexion ». Si la clé est valide mais le modèle absent, la liste des modèles accessibles s'affiche.
3. Facultatif : tarifs (USD par million de jetons) pour le calcul du coût, analyses automatiques.

## Attribuer le rôle administrateur
Après l'inscription du compte concerné (éditeur SQL Supabase) :

```sql
insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'adresse@exemple.com';
```

Ensuite, l'administration se fait depuis la page Administration de l'application.

## Réglages à faire dans le tableau de bord Supabase
1. **Authentication › URL Configuration** : renseigner l'URL de production comme *Site URL* et l'ajouter aux *Redirect URLs* (avec `/connexion` et `/reinitialisation`).
2. **Authentication › SMTP** : configurer un fournisseur d'e-mails. Le service par défaut de Supabase n'envoie qu'aux membres de l'organisation, avec un débit très limité.
3. Offre gratuite : un projet inactif une semaine est mis en pause.

## Secrets
Les clés des fournisseurs se déclarent avec `supabase secrets set NOM=valeur` (ou dans *Edge Functions › Secrets*), jamais dans le code ni dans le frontend.
