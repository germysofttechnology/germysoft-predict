import { generate, parseGenerate, parseSimulate, simulate } from "@combos/index.ts";
import { generateDemoDay, type DemoDay } from "@/services/demo/generator";
import { demoAiAnalyses } from "@/services/demo/aiDemo";
import { AiRequestError } from "./aiView";
import { ComboRequestError, oddsRowsFromInsight } from "./combosView";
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
  async getComboOdds(insights) {
    // Démonstration : uniquement les cotes 1X2 fictives déjà affichées, aucune autre cote n'est inventée
    return Object.fromEntries(insights.map((i) => [i.match.id, oddsRowsFromInsight(i)]));
  },
  async generateCombinations(request, models) {
    const parsed = parseGenerate(request, false);
    if (!parsed.ok) throw new ComboRequestError(parsed.error, "invalid");
    const ids = parsed.value.matchIds.filter((id) => models.has(id));
    if (!ids.length)
      throw new ComboRequestError("Aucune rencontre exploitable : choisissez des rencontres à venir analysées par le moteur.", "no_match");
    const result = generate(models, { ...parsed.value, matchIds: ids });
    return {
      result,
      skipped: parsed.value.matchIds.filter((id) => !models.has(id)),
      quota: null,
      generatedAt: new Date().toISOString(),
      local: true,
    };
  },
  async simulateCombination(request, models) {
    const parsed = parseSimulate(request, false);
    if (!parsed.ok) throw new ComboRequestError(parsed.error, "invalid");
    const out = simulate(models, parsed.value);
    if (!out.ok) throw new ComboRequestError(out.error, "invalid");
    return { result: out.result, quota: null, generatedAt: new Date().toISOString(), local: true };
  },
  async getSavedCombinations() {
    return [];
  },
  async saveCombination() {
    throw new ComboRequestError("Mode démonstration : l'enregistrement nécessite un compte réel.", "demo");
  },
  async deleteSavedCombination() {
    throw new ComboRequestError("Mode démonstration : aucune combinaison enregistrée.", "demo");
  },
  async requestAiAnalysis() {
    throw new AiRequestError(
      "Mode démonstration : aucune IA n'est appelée. Connectez-vous avec un compte réel (offre Starter ou supérieure) pour lancer une analyse.",
      "demo",
    );
  },
};
