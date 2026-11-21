# Supabase — projet GermySoftPredict (`ndedvbemwwksrzvdsqzy`, eu-west-1)

## Contenu
- `migrations/` — schéma versionné, déjà appliqué sur le projet :
  1. `identity_roles_plans` — profils, rôles, offres, quotas, jeu responsable, audit
  2. `sports_predictions_providers` — référentiel multi-sports, cotes, analyses, prédictions immuables, fournisseurs, favoris, notifications
  3. `reference_data` — sports, marchés, compétitions, offres, fournisseurs (aucun match ni cote)
  4. `harden_function_exposure` — fonctions internes dans le schéma `private`, index
  5. `profile_email` — e-mail recopié dans le profil
- `tests/rls.test.mjs` — 62 tests exécutés sur un Postgres embarqué (`npm run test:db`).
- `functions/` — Edge Functions à partir de la phase 3.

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
