import { supabase } from "@/services/supabase/client";
import type { AppNotification, ModelSource, ProviderStatus } from "@/types/domain";
import type { DataSource, SetupRequired } from "./DataSource";
import { AI_PROVIDERS_NOT_CONFIGURED, enforceHonestStatus } from "./providerStatus";

/**
 * Source de données réelle (Supabase).
 * Phase 2 : comptes, statuts des fournisseurs et notifications sont lus en base.
 * Les matchs arriveront avec les fournisseurs sportifs (Phase 3) et les
 * probabilités avec le moteur statistique (Phase 4) : d'ici là, la source
 * renvoie un « SetupRequired » explicite au lieu de simuler des données.
 */
const NOT_CONFIGURED: SetupRequired = {
  setupRequired: true,
  reason: "La connexion à Supabase n'est pas configurée sur ce déploiement.",
  steps: ["Renseigner VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY.", "Redéployer l'application."],
};

const SPORTS_DATA_SETUP: SetupRequired = {
  setupRequired: true,
  reason: "Aucun fournisseur de données sportives n'est encore connecté : aucun match n'est affiché plutôt que des matchs inventés.",
  steps: [
    "Choisir un fournisseur (API-Football, Sportmonks ou football-data.org) et souscrire une clé d'API.",
    "Ajouter la clé dans Supabase Secrets (jamais dans le frontend).",
    "Déployer la synchronisation automatique (Phase 3), puis lancer la première synchronisation.",
  ],
};

const ENGINE_SETUP: SetupRequired = {
  setupRequired: true,
  reason: "Les matchs sont synchronisés, mais le moteur statistique serveur n'est pas encore déployé : aucune probabilité n'est publiée.",
  steps: ["Déployer le moteur statistique GermySoft (Phase 4).", "Lancer le premier calcul des probabilités."],
};

const MODEL_IDS: ModelSource[] = ["openai", "anthropic", "deepseek", "germysoft-stats"];

async function sportsDataStatus(): Promise<SetupRequired> {
  if (!supabase) return NOT_CONFIGURED;
  const { data, error } = await supabase.from("provider_status").select("state").eq("kind", "sports_data").eq("state", "connected");
  if (error) throw new Error(`Lecture des fournisseurs impossible : ${error.message}`);
  return data.length ? ENGINE_SETUP : SPORTS_DATA_SETUP;
}

export const liveDataSource: DataSource = {
  kind: "live",
  async getDashboard() {
    return sportsDataStatus();
  },
  async getMatchesOfDay() {
    return sportsDataStatus();
  },
  async getProviderStatuses() {
    if (!supabase) return enforceHonestStatus(AI_PROVIDERS_NOT_CONFIGURED);
    const { data, error } = await supabase.from("provider_status").select("*").in("kind", ["ai", "engine"]);
    if (error) throw new Error(`Lecture des statuts impossible : ${error.message}`);
    const rows: ProviderStatus[] = data
      .filter((r) => (MODEL_IDS as string[]).includes(r.id))
      .map((r) => ({
        id: r.id as ModelSource,
        name: r.name,
        role: r.role,
        state: r.state,
        model: r.model,
        lastCheckedAt: r.last_checked_at,
        message: r.last_error ?? r.message ?? "",
      }))
      .sort((a, b) => MODEL_IDS.indexOf(a.id) - MODEL_IDS.indexOf(b.id));
    return enforceHonestStatus(rows);
  },
  async getNotifications() {
    if (!supabase) return [];
    const { data, error } = await supabase
      .from("notifications")
      .select("id, kind, title, body, created_at, read_at")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw new Error(`Lecture des notifications impossible : ${error.message}`);
    return data.map<AppNotification>((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      createdAt: n.created_at,
      kind: n.kind === "account" ? "system" : n.kind,
      read: Boolean(n.read_at),
    }));
  },
};
