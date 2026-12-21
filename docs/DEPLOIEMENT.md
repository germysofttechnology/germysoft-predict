# Déploiement — Cloudflare Pages

Le frontend est statique. Le backend (base, authentification, Edge Functions) reste sur Supabase.

## 1. Réglages du projet Pages

| Champ | Valeur |
|---|---|
| Dépôt | `germysofttechnology/germysoft-predict`, branche `main` |
| Commande d'installation | `npm ci` |
| Commande de build | `npm run build` |
| Dossier de sortie | `dist` |
| Variable `NODE_VERSION` | `22` |

Le fichier `public/_redirects` (`/* /index.html 200`) est copié dans `dist/` par Vite. Il permet de recharger une page comme `/matchs` sans erreur 404.

## 2. Variables d'environnement (Pages → Paramètres → Variables)

Variables publiques, à définir pour l'environnement Production :

| Nom | Valeur | Rôle |
|---|---|---|
| `VITE_SUPABASE_URL` | URL du projet Supabase (`https://ndedvbemwwksrzvdsqzy.supabase.co`) | Adresse du backend |
| `VITE_SUPABASE_ANON_KEY` | clé **publishable/anon** du projet | Clé publique, sans droits d'administration |
| `VITE_ENABLE_DEMO` | `false` ou `true` | `true` affiche le mode démonstration (données fictives signalées). Choisissez-le selon votre stratégie commerciale. |

Ne jamais ajouter ici une clé secrète (OpenAI, Anthropic, DeepSeek, API sportives, paiement, Resend). Elles restent dans les *Secrets* Supabase des Edge Functions.

## 3. Supabase : autoriser le nouveau domaine

1. *Authentication* → *URL Configuration* : *Site URL* = `https://VOTRE-DOMAINE`, et ajoutez `https://VOTRE-DOMAINE/**` aux *Redirect URLs*.
2. *Edge Functions* → *Secrets* : `ALLOWED_ORIGINS` = `https://VOTRE-DOMAINE` (plusieurs valeurs séparées par des virgules si besoin, par exemple avec `www`).
3. Redéployer les Edge Functions depuis le dépôt.

## 4. Contrôle après mise en ligne

- Ouvrir le domaine en navigation privée, puis recharger `/matchs` : la page doit s'afficher.
- Se connecter, puis ouvrir `/abonnements` : le retour de paiement doit y revenir.
- Vérifier le cadenas HTTPS.

## 5. Vérifier en local avant de pousser

```
npm ci
npm run typecheck && npm run lint && npm run build
npx vite preview
```
