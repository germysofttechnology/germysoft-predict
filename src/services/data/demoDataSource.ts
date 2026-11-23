import { generateDemoDay, type DemoDay } from "@/services/demo/generator";
import { demoAiAnalyses } from "@/services/demo/aiDemo";
import { AiRequestError } from "./aiView";
import { parsePerformance } from "./consensusView";
import { DEFAULT_CONSENSUS_SETTINGS } from "@/types/consensus";
import type { DataSource } from "./DataSource";
import { AI_PROVIDERS_NOT_CONFIGURED, enforceHonestStatus } from "./providerStatus";

const cache = new Map<string, DemoDay>();

function dayData(day: Date): DemoDay {
  const key = day.toISOString().slice(0, 10);
  let d = cache.get(key);
  if (!d) {
    d = generateDemoDay(day);
    cache.set(key, d);
  }
  return d;
}

export const demoDataSource: DataSource = {
  kind: "demo",
  async getDashboard(day) {
    return dayData(day).dashboard;
  },
  async getMatchesOfDay(day) {
    return dayData(day).dashboard.insights;
  },
  async getProviderStatuses() {
    return enforceHonestStatus([
      ...AI_PROVIDERS_NOT_CONFIGURED,
      {
        id: "germysoft-stats",
        name: "Moteur statistique GermySoft",
        role: "Poisson bayésien, Dixon-Coles, Elo, régression logistique, Monte-Carlo",
        state: "demo",
        model: "gs-engine-4.0.0",
        lastCheckedAt: new Date().toISOString(),
        message: "Moteur exécuté dans le navigateur sur un historique fictif, validé hors échantillon.",
      },
    ]);
  },
  async getNotifications() {
    return dayData(new Date()).notifications;
  },
  async getAiAnalyses(insights) {
    return Object.fromEntries(insights.map((i) => [i.match.id, demoAiAnalyses(i)]));
  },
  async getConsensusMethod() {
    // Aucune rencontre réglée avec des analyses IA en démo : poids égaux, rien d'inventé
    return { performance: parsePerformance([]), settings: DEFAULT_CONSENSUS_SETTINGS, fictional: true };
  },
  async requestAiAnalysis() {
    throw new AiRequestError(
      "Mode démonstration : aucune IA n'est appelée. Connectez-vous avec un compte réel (offre Starter ou supérieure) pour lancer une analyse.",
      "demo",
    );
  },
};
