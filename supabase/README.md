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
- `tests/rls.test.mjs` — 93 tests exécutés sur un Postgres embarqué (`npm run test:db`).
- `functions/sports-sync/` — Edge Function de synchronisation (déployée, `verify_jwt = false`, authentification interne : admin JWT ou secret de tâche planifiée).

## Brancher un fournisseur de données
1. Créer la clé chez le fournisseur choisi.
2. Supabase › Edge Functions › Secrets : ajouter `API_FOOTBALL_KEY`, `FOOTBALL_DATA_TOKEN`, `SPORTMONKS_TOKEN` et/ou `THE_ODDS_API_KEY`.
3. Application › Administration › Données sportives : « Tester la connexion », « Utiliser comme source », « Associer les compétitions », puis « Synchroniser le calendrier ».
4. Les tâches planifiées prennent ensuite le relais automatiquement.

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
