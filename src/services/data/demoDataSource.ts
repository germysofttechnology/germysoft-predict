import { generate, parseGenerate, parseSimulate, simulate } from "@combos/index.ts";
import { generateDemoDay, type DemoDay } from "@/services/demo/generator";
import { demoAiAnalyses } from "@/services/demo/aiDemo";
import { AiRequestError } from "./aiView";
import { ComboRequestError, oddsRowsFromInsight } from "./combosView";
import { DEFAULT_ALERT_SETTINGS, valueCandidates, valueFlags } from "@/lib/stats/valueBets";
import { demoLive } from "@/services/demo/liveDemo";
import type { ValueBet } from "@/types/value";
import { parsePerformance } from "./consensusView";
import { DEFAULT_CONSENSUS_SETTINGS } from "@/types/consensus";
import type { DataSource } from "./DataSource";
import { loadDemoHistory } from "@/services/demo/historyClient";
import { buildAutopsy } from "@/lib/stats/autopsy";
import { aggregatePerformance, finalizePerformance } from "@/lib/stats/performance";
import { HISTORY_PAGE_SIZE } from "@/types/history";
import { AI_PROVIDERS_NOT_CONFIGURED, enforceHonestStatus } from "./providerStatus";

const cache = new Map<string, DemoDay>();

const notAfter = (iso: string, limit: number) => new Date(Math.min(Date.parse(iso), limit)).toISOString();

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
  async getValueBets() {
    const now = Date.now();
    const s = DEFAULT_ALERT_SETTINGS;
    const days = [0, 1, 2].map((n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return dayData(d).dashboard.insights;
    });
    const bets: ValueBet[] = [];
    for (const i of days.flat()) {
      if (i.match.status !== "scheduled" || new Date(i.match.kickoff).getTime() <= now || i.engine?.status !== "published") continue;
      // Démonstration : seules les cotes 1X2 fictives existent, aucune autre cote n'est inventée
      for (const c of valueCandidates(i.engine.markets, oddsRowsFromInsight(i), s.valueMinEv)) {
        bets.push({
          id: `${i.match.id}|${c.market}|${c.selection}`,
          matchId: i.match.id,
          kickoff: i.match.kickoff,
          home: i.match.home.name,
          away: i.match.away.name,
          competition: i.competition.name,
          market: c.market,
          selection: c.selection,
          label: c.label,
          bookmaker: c.bookmaker,
          odds: c.odds,
          modelProbability: c.modelProbability,
          marketProbability: c.marketProbability,
          expectedValue: c.expectedValue,
          edge: c.marketProbability != null ? c.modelProbability - c.marketProbability : null,
          flags: valueFlags(c, i.match.dataQuality.score, i.engine.uncertainty?.level ?? null, s),
          dataQuality: i.match.dataQuality.score,
          uncertainty: i.engine.uncertainty?.level ?? null,
          // Le moteur de démonstration date ses sorties du début du jour du match : jamais dans le futur
          firstDetectedAt: notAfter(i.engine.generatedAt, now),
          firstOdds: c.odds,
          firstExpectedValue: c.expectedValue,
          lastSeenAt: notAfter(i.odds?.observedAt ?? i.engine.generatedAt, now),
        });
      }
    }
    return { bets: bets.sort((a, b) => b.expectedValue - a.expectedValue), settings: s, generatedAt: new Date().toISOString(), fictional: true };
  },
  async getLiveBoard() {
    const now = new Date();
    const from = now.getTime() - 5 * 3600_000;
    const to = now.getTime() + 3 * 3600_000;
    const matches = dayData(now)
      .dashboard.insights.filter((i) => {
        const k = new Date(i.match.kickoff).getTime();
        return k >= from && k <= to;
      })
      .map((i) => demoLive(i, now))
      .filter((m) => m.status !== "finished" || new Date(m.insight.match.kickoff).getTime() >= now.getTime() - 4 * 3600_000);
    return { matches, generatedAt: now.toISOString(), cadenceMinutes: null, liveEnabled: true, fictional: true };
  },
  async getHistory(f) {
    const h = await loadDemoHistory();
    const now = Date.now();
    // Démonstration : historique fictif du moteur uniquement, rencontres terminées
    const all =
      f.kind !== "engine" || f.state !== "finished"
        ? []
        : h.entries.filter(
            (e) =>
              (f.days == null || Date.parse(e.match.kickoffAt) >= now - f.days * 86_400_000) &&
              (!f.competitionId || e.match.competition.id === f.competitionId),
          );
    const start = f.page * HISTORY_PAGE_SIZE;
    return {
      entries: all.slice(start, start + HISTORY_PAGE_SIZE),
      total: all.length,
      page: f.page,
      pageSize: HISTORY_PAGE_SIZE,
      competitions: h.competitions,
      demo: true,
    };
  },
  async getAutopsy(matchId, kind) {
    const h = await loadDemoHistory();
    const entry = h.entries.find((e) => e.match.id === matchId && e.kind === kind);
    const input = h.autopsy.get(matchId);
    return entry && input ? { entry, autopsy: buildAutopsy(input) } : null;
  },
  async getPerformance(f) {
    const h = await loadDemoHistory();
    const names = Object.fromEntries(h.competitions.map((c) => [c.id, c.name]));
    const raw = aggregatePerformance(h.evalRows, h.valueRows, {
      market: f.market,
      days: f.days,
      competitionId: f.competitionId,
      competitionNames: names,
    });
    const report = finalizePerformance({
      ...raw,
      market: f.market,
      days: f.days,
      competition: f.competitionId,
      generated_at: new Date().toISOString(),
      backtests: h.backtests.filter((b) => !f.competitionId || b.competition_id === f.competitionId),
      ai: [],
    });
    return { ...report, competitions: h.competitions, demo: true };
  },
  async requestAiAnalysis() {
    throw new AiRequestError(
      "Mode démonstration : aucune IA n'est appelée. Connectez-vous avec un compte réel (offre Starter ou supérieure) pour lancer une analyse.",
      "demo",
    );
  },
};
