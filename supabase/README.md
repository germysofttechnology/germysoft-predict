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
  17. `value_live_notifications` — réglages des alertes, du direct et des e-mails ; value bets (`value_signals`, détection, première détection immuable) ; état en direct des matchs ; notifications (préférences, déduplication, déclencheurs de match, de cotes et d'analyse) ; file d'envoi des e-mails ; vue d'ensemble administrateur
  18. `schedule_live_notifications` — direct toutes les 5 minutes (appel seulement si nécessaire), e-mails toutes les 10 minutes, maintenance des alertes (03:50 UTC), notifications dans la publication Realtime
  19. `history_performance` — rencontres : `decided_in` et score du temps réglementaire ; règlement automatique des prédictions et des value bets (déclencheur `matches_settle`, `private.settle_match`, définitif) ; cote de clôture (`private.closing_line`, `odds_snapshots.is_closing`) ; `get_performance` (statistiques suffisantes du Performance Lab, RLS appliquée) ; vue d'ensemble et règlement manuel administrateur
  20. `schedule_settlement` — balayage de règlement quotidien (03:40 UTC)
  21. `billing_admin_rg` — prestataires de paiement (CinetPay, Paystack) ; commandes, événements de paiement et reçus numérotés immuables ; devis et attribution des périodes (prolongation, montée d'offre au prorata) ; remboursement enregistré ; échéances et rappels ; offres modifiables par fonction uniquement (`admin_update_plan`) ; suspension de compte (bloque aussi Supabase Auth) ; jeu responsable : délai de réflexion (`rg_set_limits`), temps d'utilisation compté par le serveur (`rg_heartbeat`), limite quotidienne appliquée aux quotas ; identité légale et paramètres publics (`get_public_settings`) ; fiche utilisateur et vue d'ensemble des paiements pour l'administration
  22. `schedule_billing` — vérification des commandes en attente toutes les 10 minutes (appel seulement si nécessaire) et maintenance de facturation quotidienne (04:20 UTC)
- `tests/rls.test.mjs` — 489 tests exécutés sur un Postgres embarqué (`npm run test:db`), dont la parité SQL / TypeScript du consensus (`tests/consensus_vectors.json`), des value bets (`tests/value_vectors.json`) et du règlement et du Performance Lab (`tests/performance_vectors.json`, jeu de données dans `tests/performance_vectors.src.ts`).
- `functions/sports-sync/` — Edge Function de synchronisation (déployée, `verify_jwt = false`, authentification interne : admin JWT ou secret de tâche planifiée).
- `functions/stats-engine/` — Edge Function du moteur statistique (déployée, même authentification). Le moteur lui-même est dans `functions/_shared/engine/`.
- `functions/ai-orchestrator/` — GermySoft AI Orchestrator (déployé, même authentification ; les utilisateurs connectés peuvent lancer `analyze`, soumis au quota de leur offre).
- `functions/combinator/` — générateur de combinaisons et simulateur (déployé, `verify_jwt = false`, utilisateur connecté uniquement, quotas de l'offre). Le calcul est dans `functions/_shared/combos/`.
- `functions/payments/` — paiements (`checkout`, `confirm`, `health`, `reconcile`) et notifications des prestataires (`?provider=cinetpay|paystack`, signature vérifiée). `verify_jwt = false`, authentification interne. Le statut, le montant et la devise sont toujours relus auprès de l'API du prestataire. Secrets : `CINETPAY_API_KEY`, `CINETPAY_SITE_ID`, `CINETPAY_SECRET_KEY`, `PAYSTACK_SECRET_KEY`.
- `functions/account/` — suppression du compte par son titulaire (confirmation « SUPPRIMER », refusée pendant une auto-exclusion ou un paiement en cours ; reçus conservés, détachés du compte).
- `functions/notify-email/` — envoi des notifications par e-mail via Resend (déployé, `verify_jwt = false` ; `dispatch` par la tâche planifiée ou un administrateur, `health` et `test` réservés aux administrateurs). Secret : `RESEND_API_KEY`.
- `functions/sports-sync/` gère aussi la tâche `live` (scores, minute et phase des matchs en cours) et transmet, quand le fournisseur les donne, la façon dont la rencontre s'est décidée (`decided_in` : temps réglementaire, prolongation, tirs au but) et le score à 90 minutes, nécessaires au règlement (version 5).

Déploiement des fonctions avec la CLI : `supabase functions deploy sports-sync --no-verify-jwt`, `supabase functions deploy stats-engine --no-verify-jwt` et `supabase functions deploy ai-orchestrator --no-verify-jwt`, `supabase functions deploy combinator --no-verify-jwt`, `supabase functions deploy notify-email --no-verify-jwt` (la CLI regroupe `_shared` automatiquement). Les versions en ligne ont été déployées sous forme d'un fichier unique généré par esbuild à partir de ces sources.

## Brancher un fournisseur de données
1. Créer la clé chez le fournisseur choisi.
2. Supabase › Edge Functions › Secrets : ajouter `API_FOOTBALL_KEY`, `FOOTBALL_DATA_TOKEN`, `SPORTMONKS_TOKEN` et/ou `THE_ODDS_API_KEY`.
3. Application › Administration › Données sportives : « Tester la connexion », « Utiliser comme source », « Associer les compétitions », « Synchroniser le calendrier », puis « Importer l'historique » (saison en cours et précédente, nécessaire au moteur : au moins 210 matchs terminés par compétition).
4. Administration › Moteur statistique : « Exécuter » pour une première analyse ; les tâches planifiées prennent ensuite le relais automatiquement.

## Activer les IA
1. Supabase › Edge Functions › Secrets : `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` et/ou `DEEPSEEK_API_KEY`.
2. Application › Administration › Intelligence artificielle : vérifier le modèle, « Activer », puis « Tester la connexion ». Si la clé est valide mais le modèle absent, la liste des modèles accessibles s'affiche.
3. Facultatif : tarifs (USD par million de jetons) pour le calcul du coût, analyses automatiques.

## Activer les e-mails de notification
1. Créer un compte Resend, vérifier le domaine d'envoi (enregistrements DNS) et créer une clé d'API.
2. Supabase › Edge Functions › Secrets : `RESEND_API_KEY`.
3. Application › Administration › Alertes et direct : expéditeur (ex. `GermySoft-Predict <alertes@votre-domaine.ci>`), adresse de l'application, « Enregistrer », puis « Tester la connexion » et « M'envoyer un e-mail d'essai ». Les utilisateurs peuvent ensuite activer l'e-mail dans Paramètres.

## Activer le paiement
1. Ouvrir un compte marchand CinetPay (Wave, Orange Money, MTN MoMo, Moov Money) ou Paystack (Wave, Orange Money, MTN MoMo, carte) et faire valider l'activité (vente d'abonnements d'analyse, aucune prise de paris).
2. Supabase › Edge Functions › Secrets : `CINETPAY_API_KEY`, `CINETPAY_SITE_ID` et `CINETPAY_SECRET_KEY` (signature des notifications), ou `PAYSTACK_SECRET_KEY`.
3. Paystack uniquement : déclarer l'adresse de notification affichée dans Administration › Offres et paiements comme « Webhook URL ». CinetPay la reçoit à chaque paiement.
4. Administration › Paramètres : adresse de l'application (le retour après paiement n'est accepté que vers elle), identité de l'éditeur.
5. Administration › Offres et paiements : prix des offres (au moins 100 FCFA, multiple de 5), prestataire actif, puis « Tester la connexion ». Le paiement n'est proposé qu'après un test réussi.

## Règlement des prédictions
Automatique : dès qu'une rencontre est importée comme terminée, annulée ou abandonnée, ses prédictions et ses value bets sont réglés sur le score du temps réglementaire, puis un balayage quotidien rattrape les rencontres restantes. Administration › Règlement affiche les compteurs, la dernière exécution, les rencontres « non réglées » (motif : score du temps réglementaire non fourni, rencontre sans score…) et permet de « Régler maintenant ». Un règlement définitif ne peut plus être modifié.

## Régler le direct
Administration › Alertes et direct : intervalle (10 minutes par défaut) et budget de requêtes par jour (24 par défaut). Sur l'offre gratuite d'API-Football (100 requêtes par jour), le calendrier et les résultats en consomment déjà environ 60 : ne pas dépasser 30 à 35 requêtes pour le direct.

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
