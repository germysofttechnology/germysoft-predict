import type { DataSource, SetupRequired } from "./DataSource";
import { AI_PROVIDERS_NOT_CONFIGURED, enforceHonestStatus } from "./providerStatus";

/**
 * Source de données réelle.
 * Phase 1 : l'infrastructure Supabase n'est pas encore déployée, donc chaque
 * appel renvoie un objet « SetupRequired » explicite au lieu de simuler des données.
 * Phases 2–3 : lecture des tables matches / predictions / odds via Supabase.
 */
const SPORTS_DATA_SETUP: SetupRequired = {
  setupRequired: true,
  reason: "Aucun fournisseur de données sportives n'est encore connecté.",
  steps: [
    "Déployer le schéma Supabase (Phase 2).",
    "Ajouter la clé API-Football, Sportmonks ou football-data.org dans Supabase Secrets (Phase 3).",
    "Lancer la première synchronisation depuis Administration › API sportives.",
  ],
};

export const liveDataSource: DataSource = {
  kind: "live",
  async getDashboard() {
    return SPORTS_DATA_SETUP;
  },
  async getMatchesOfDay() {
    return SPORTS_DATA_SETUP;
  },
  async getProviderStatuses() {
    return enforceHonestStatus([
      ...AI_PROVIDERS_NOT_CONFIGURED,
      {
        id: "germysoft-stats",
        name: "Moteur statistique GermySoft",
        role: "Poisson, Dixon-Coles, Elo…",
        state: "missing_config",
        model: null,
        lastCheckedAt: null,
        message: "Le moteur serveur sera déployé en Phase 4.",
      },
    ]);
  },
  async getNotifications() {
    return [];
  },
};
