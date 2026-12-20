# GermySoft-Predict

**Analyser. Anticiper. Décider.**

Plateforme d'intelligence artificielle et de prédiction sportive éditée par **GermySoft-Technology**.

> Les probabilités affichées sont des estimations statistiques, jamais des certitudes. Parier comporte un risque de perte et aucun gain n'est garanti. GermySoft-Predict ne place aucun pari. Réservé aux personnes majeures.

## État du projet

| Phase | Contenu                                                                                                                                                                                                                                                                                                     | État        |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| 1     | Identité graphique, navigation, page de connexion, Dashboard                                                                                                                                                                                                                                                | ✅ Livrée   |
| 2     | Supabase : authentification, rôles, offres et quotas, schéma, RLS, jeu responsable                                                                                                                                                                                                                          | ✅ Livrée   |
| 3     | Fournisseurs de données sportives (API-Football, Sportmonks, football-data.org, The Odds API), synchronisation planifiée                                                                                                                                                                                    | ✅ Livrée   |
| 4     | Moteur statistique : Poisson bayésien, Dixon-Coles, Elo, régression logistique, gradient boosting, validation hors échantillon, calibration, Monte-Carlo                                                                                                                                                    | ✅ Livrée   |
| 5     | GermySoft AI Orchestrator : OpenAI, Claude et DeepSeek en parallèle, sortie JSON stricte validée, tolérance aux pannes, quotas, journal des appels                                                                                                                                                          | ✅ Livrée   |
| 6     | Consensus : moyenne pondérée par la performance mesurée (appariée au moteur, rétrécie vers des poids égaux), médiane, écart, désaccord, divergences expliquées, prédictions de consensus immuables                                                                                                          | ✅ Livrée   |
| 7     | Générateur de combinaisons (exhaustif ou optimisé, 2 à 8 sélections, corrélations exactes d'une même rencontre) et simulateur Monte-Carlo (10 000 à 100 000 tirages, scénarios hypothétiques)                                                                                                               | ✅ Livrée   |
| 8     | Value Bets (moteur contre cotes sans marge, avertissements, première détection figée), matchs en direct (synchronisation économe en quota, estimation indicative), notifications (application, temps réel, e-mail)                                                                                          | ✅ Livrée   |
| 9     | Historique (règlement automatique sur le score du temps réglementaire, cote de clôture), autopsie factuelle, Performance Lab (Brier, log loss, calibration, intervalles de confiance, ROI et CLV des value bets, backtests)                                                                                 | ✅ Livrée   |
| 10    | Administration complète (utilisateurs et suspensions, offres et prix, paiements, paramètres légaux, journal paginé), monétisation (CinetPay ou Paystack, prépayé, reçus), jeu responsable renforcé (temps compté par le serveur, délai de réflexion, pause), pages légales, export et suppression du compte | ✅ Livrée   |
| 11    | Tests et optimisation                                                                                                                                                                                                                                                                                       | ⏭️ Suivante |

Voir [docs/ROADMAP.md](docs/ROADMAP.md) et [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Démarrage

## Ouvrir la dernière version depuis GitHub

Une seule commande met à jour le code depuis GitHub, installe les dépendances et lance l'application sur http://localhost:8080 :

```bash
npm run maj-et-lancer
```

Elle exige un dépôt déjà cloné (`git clone https://github.com/germysofttechnology/germysoft-predict`) et Node.js installé. Sans fichier `.env.local`, le mode démonstration fonctionne ; la connexion réelle utilise les valeurs publiques de `src/config/supabase.public.ts`.

```bash
npm install
cp .env.example .env.local   # facultatif en Phase 1
npm run dev                  # http://localhost:8080
```

L'application se connecte au projet Supabase **GermySoftPredict** (URL et clé _publishable_ publiques dans `src/config/supabase.public.ts`, remplaçables par `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`). Un **mode démonstration** reste disponible : toutes ses données sont fictives et signalées comme telles.

| Commande                             | Rôle                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                        | Serveur de développement                                                                                                                                                                                                                                                                                                          |
| `npm run build`                      | Build de production (`dist/`)                                                                                                                                                                                                                                                                                                     |
| `npm run build:preview`              | Build statique autonome (chemins relatifs + routage par hash)                                                                                                                                                                                                                                                                     |
| `npm test`                           | 228 tests unitaires : moteur statistique, orchestrateur IA, consensus, combinaisons et simulateur, value bets, estimation en direct, règlement et statistiques de performance (parité avec SQL), autopsie, paiements (CinetPay, Paystack, signatures, adresse de retour), e-mails, adaptateurs fournisseurs, conversions (Vitest) |
| `npm run test:db`                    | 489 tests du schéma SQL, des RLS, des imports, du moteur, de l'orchestrateur IA, du consensus, des combinaisons, des value bets, du direct, des notifications, du règlement, du Performance Lab, des paiements, de la suspension et du jeu responsable (Postgres embarqué)                                                        |
| `npm run lint` / `npm run typecheck` | Qualité du code                                                                                                                                                                                                                                                                                                                   |

## Activer les IA (Phase 5)

1. Supabase › Edge Functions › Secrets : ajouter `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` et/ou `DEEPSEEK_API_KEY` (une seule suffit).
2. Administration › Intelligence artificielle : choisir le modèle, activer le fournisseur, cliquer « Tester la connexion » (liste des modèles, aucun jeton consommé). Le statut « Connecté » n'apparaît qu'après ce test réussi ou une analyse réelle.
3. Facultatif : saisir les tarifs du fournisseur (USD par million de jetons) pour que le coût de chaque appel soit calculé ; activer les analyses automatiques (désactivées par défaut).
4. Les utilisateurs Starter et plus lancent une analyse depuis la page **Prédictions IA** (quota journalier de leur offre, rendu si aucune IA ne répond).

## Consensus (Phase 6)

Calculé automatiquement par la base après chaque exécution du moteur et chaque analyse IA : il faut le moteur statistique (validé) et au moins une IA. Les poids restent égaux tant qu'une IA n'a pas 30 rencontres réglées analysées en même temps que le moteur ; ensuite ils suivent l'écart de log loss mesuré, rétréci vers zéro. Réglages et recalcul : Administration › IA et consensus. Page **Consensus IA** réservée aux offres Premium et Expert.

## Combinaisons et simulateur (Phase 7)

Les probabilités viennent de la matrice des scores publiée par le moteur : exactes pour plusieurs sélections d'une même rencontre (corrélations comprises), produit entre rencontres différentes. La cote d'un combiné et son espérance ne sont calculées que si chaque sélection est cotée et qu'aucune rencontre n'apparaît deux fois ; aucune cote n'est inventée. Le calcul passe par l'Edge Function `combinator` (quota journalier de l'offre, consommé seulement après validation) ; l'évaluation exacte d'une combinaison composée à la main est gratuite. Les combinaisons enregistrées sont privées et comptent dans la limite de favoris. Aucun pari n'est placé.

## Value Bets, direct et notifications (Phase 8)

- **Value Bets** (offres Premium et Expert) : calculés par la base après chaque exécution du moteur et chaque relevé de cotes, sur le 1X2, les plus/moins de buts et « les deux équipes marquent ». Espérance = probabilité du moteur × meilleure cote − 1 ; la probabilité du marché sans marge sert de référence. Les signaux à écart inhabituel, données incomplètes ou incertitude élevée sont signalés et jamais notifiés. La première détection (cote, espérance, date) est figée pour la mesure de performance de la phase 9. Une espérance positive n'est pas un gain.
- **Direct** : la tâche planifiée (toutes les 5 minutes) n'interroge le fournisseur que si un match se joue ou va commencer, après l'intervalle et dans le budget du jour réglés dans Administration › Alertes et direct (API-Football gratuit : 100 requêtes par jour). L'estimation en direct (Poisson sur le temps restant à partir des buts attendus d'avant-match) est indicative et jamais enregistrée.
- **Notifications** : value bets et mouvements de cotes sur les favoris (rencontre, équipe, compétition), coup d'envoi, buts et score final des rencontres suivies, analyses IA terminées. Préférences dans Paramètres ; aucune alerte de cote pendant une auto-exclusion ; affichage en temps réel (Supabase Realtime).
- **E-mails** (facultatif) : ajouter `RESEND_API_KEY` dans Supabase Secrets, renseigner l'expéditeur (domaine vérifié dans Resend) et l'adresse de l'application dans Administration › Alertes et direct, puis « Tester la connexion ». L'option e-mail des utilisateurs reste bloquée tant que ce test n'a pas réussi.

## Administration, monétisation et jeu responsable (Phase 10)

- **Paiement** : CinetPay (Wave, Orange Money, MTN MoMo, Moov Money) ou Paystack (Wave, Orange Money, MTN MoMo, carte), au choix de l'administrateur. Prépayé, sans prélèvement automatique : un mois vaut 30 jours. La page de paiement est créée par l'Edge Function `payments` ; les clés restent dans Supabase Secrets. Une période n'est accordée qu'après vérification auprès du prestataire (montant et devise identiques à la commande), une seule fois, que l'information arrive par la notification du prestataire, par le retour de l'utilisateur ou par la vérification planifiée (toutes les 10 minutes). Prolonger la même offre ajoute la période à l'échéance ; passer à une offre supérieure est immédiat et convertit les jours restants au prorata des prix. Reçu numéroté (REC-AAAA-NNNNNN), imprimable, non modifiable ; ce n'est pas une facture normalisée. Rappel avant échéance, retour à Free à l'échéance. Le paiement n'est jamais proposé tant que le prestataire n'a pas réussi un test de connexion.
- **Administration** : onglets Offres et paiements (revenus mesurés sur les commandes réellement payées, prix et quotas, prestataire, test de connexion, commandes, remboursement enregistré), Utilisateurs (filtres, pagination, fiche avec commandes, temps du jour, attribution d'une offre à durée limitée, suspension motivée qui bloque aussi la connexion), Paramètres (identité de l'éditeur, délai de réflexion, ressources d'aide, adresse de l'application), Journal d'audit paginé et filtrable.
- **Jeu responsable** : temps d'utilisation compté par le serveur sur tous les appareils ; limite quotidienne ferme (accès suspendu jusqu'à minuit UTC et quotas refusés par le serveur) ; une limite se resserre immédiatement mais ne se relève qu'après un délai de réflexion (24 h par défaut) ; pause de 1 ou 3 jours en plus de l'auto-exclusion ; aucun achat pendant une pause ou une auto-exclusion.
- **Pages légales publiques** : mentions légales, conditions générales d'utilisation et de vente, politique de confidentialité, jeu responsable. L'identité de l'éditeur vient de l'administration ; un champ vide s'affiche « Non renseigné ». Ces textes sont des modèles à faire valider par un conseil juridique.
- **Données personnelles** : export JSON depuis le profil ; suppression du compte (mot de passe et confirmation « SUPPRIMER », refusée pendant une auto-exclusion) ; les reçus sont conservés, détachés du compte.

## Historique et Performance Lab (Phase 9)

- **Règlement automatique** : dès qu'une rencontre passe à « terminée », « annulée » ou « abandonnée », la base règle ses prédictions (moteur, consensus) et ses value bets, puis un balayage quotidien (03 h 40 UTC) rattrape les oubliés. Les paris sont réglés sur le **score du temps réglementaire (90 minutes)** : prolongation et tirs au but ne comptent pas. Si la source ne fournit pas ce score pour une rencontre de coupe, la prédiction reste « non réglée » avec la raison, jamais devinée. « Remboursé sans nul » est remboursé sur un nul ; une rencontre annulée ou abandonnée rembourse tout. Un règlement définitif ne change plus jamais.
- **Cote de clôture** : la dernière cote de chaque bookmaker avant le coup d'envoi est marquée, et sa probabilité sans marge sert de référence au marché.
- **Historique** (`/historique`) : rencontres analysées, filtres par état, période, compétition et source, détail de chaque prédiction et **autopsie** factuelle (score le plus probable, rang du score réel, niveau de surprise, mouvement des cotes, qualité des données, xG si fournis). Aucune cause n'est inventée.
- **Performance Lab** (`/performance`) : Brier, log loss et précision du moteur et du consensus face au marché (cote de clôture) et à une référence naïve, avec intervalles de confiance à 95 % ; courbe de calibration ; évolution hebdomadaire ; répartition par marché et par compétition ; backtests hors échantillon du moteur ; ROI hypothétique (mise fictive d'une unité à la première cote détectée) et CLV des value bets (Premium et Expert). Aucun verdict n'est affiché avant 30 rencontres appariées. Un résultat passé ne garantit rien.
- **Administration › Règlement** : compteurs, dernier balayage, rencontres non réglées et bouton « Régler maintenant » (journalisé).

## Pile technique

React 18, TypeScript (strict), Vite 6, Tailwind CSS 3 (conventions shadcn/ui), Radix UI, Lucide, Recharts, TanStack Query, React Router 6, Supabase JS, police Geist embarquée.

## Règles non négociables

1. **Aucune clé secrète dans le frontend.** Clés OpenAI, Anthropic, DeepSeek, API-Football, Sportmonks, The Odds API, football-data.org, Resend, CinetPay, Paystack : uniquement dans **Supabase Secrets**, utilisées par les Edge Functions.
2. **Aucune donnée inventée.** Une statistique absente de la source reste absente ; un fournisseur non testé n'est jamais affiché « Connecté ».
3. **Démo clairement identifiée.** Bandeau permanent, badges « Démo », équipes fictives.
4. **Aucune promesse de gain**, aucun placement automatique de pari.
