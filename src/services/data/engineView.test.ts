import { describe, expect, it } from "vitest";
import { bestValueFromEngine, engineNote, parseEngineOutput, statsFromEngine, withEngine } from "./engineView";
import type { MatchInsight } from "@/types/domain";

const published = {
  match_id: "m1",
  status: "published" as const,
  engine_version: "gs-engine-4.0.0",
  created_at: "2026-11-21T10:15:00Z",
  payload: {
    reasons: [],
    probabilities: { home: 0.5, draw: 0.27, away: 0.23 },
    expectedGoals: { home: 1.6, away: 1.0 },
    models: [{ id: "dixon-coles", label: "Dixon-Coles", probabilities: [0.49, 0.28, 0.23], weight: 0.6 }],
    markets: [
      { market: "FT_1X2", selection: "home", label: "Victoire domicile", probability: 0.5, fairOdds: 2 },
      { market: "OU_2.5", selection: "over", label: "Plus de 2,5 buts", probability: 0.52, fairOdds: 1.92 },
      { market: "BTTS", selection: "yes", label: "Les deux équipes marquent", probability: 0.49, fairOdds: 2.04 },
    ],
    topScores: [{ home: 1, away: 0, p: 0.11 }],
    value: [
      {
        market: "FT_1X2",
        selection: "home",
        label: "Victoire domicile",
        odds: 2.2,
        bookmaker: "bk",
        marketProbability: 0.44,
        modelProbability: 0.5,
        expectedValue: 0.1,
      },
      {
        market: "FT_1X2",
        selection: "away",
        label: "Victoire extérieur",
        odds: 4.5,
        bookmaker: "bk",
        marketProbability: 0.21,
        modelProbability: 0.23,
        expectedValue: 0.035,
      },
      {
        market: "OU_2.5",
        selection: "over",
        label: "Plus de 2,5",
        odds: 2.5,
        bookmaker: "bk",
        marketProbability: 0.4,
        modelProbability: 0.52,
        expectedValue: 0.3,
      },
    ],
    context: null,
  },
};

const base: MatchInsight = {
  bookOdds: [],
  match: {
    id: "m1",
    sport: "football",
    competitionId: "c",
    kickoff: "2026-11-21T20:00:00Z",
    home: { id: "h", name: "Domicile", shortName: "DOM" },
    away: { id: "a", name: "Extérieur", shortName: "EXT" },
    status: "scheduled",
    dataQuality: { score: 70, available: [], missing: [], lastSyncAt: "2026-11-21T09:00:00Z" },
  },
  competition: { id: "c", name: "Ligue", country: "", sport: "football", color: "#000" },
  stats: null,
  statsNote: "en attente",
  aiEstimates: [],
  consensus: null,
  odds: null,
  openingOdds: null,
  marketProbabilities: null,
  bookmakerMargin: null,
  bestValue: null,
};

describe("lecture des sorties du moteur", () => {
  it("convertit une sortie publiée en statistiques du tableau de bord", () => {
    const a = parseEngineOutput(published);
    const s = statsFromEngine(a)!;
    expect(s.probabilities).toEqual({ home: 0.5, draw: 0.27, away: 0.23 });
    expect(s.over25).toBe(0.52);
    expect(s.bttsYes).toBe(0.49);
    expect(s.topScore).toEqual({ home: 1, away: 0, p: 0.11 });
  });

  it("ne retient que la meilleure espérance 1X2 au-dessus du seuil", () => {
    const v = bestValueFromEngine(parseEngineOutput(published))!;
    expect(v.selection).toBe("home");
    expect(v.expectedValue).toBe(0.1);
    expect(bestValueFromEngine(parseEngineOutput(published), 0.2)).toBeNull();
  });

  it("n'affiche aucune probabilité pour une sortie non publiée, même si le contenu en contient", () => {
    const a = parseEngineOutput({
      ...published,
      status: "insufficient_data",
      payload: { ...published.payload, reasons: ["Historique insuffisant pour Promu FC"] },
    });
    expect(a.probabilities).toBeNull();
    expect(statsFromEngine(a)).toBeNull();
    expect(bestValueFromEngine(a)).toBeNull();
    expect(engineNote(a, "x")).toBe("Historique insuffisant pour Promu FC");
    const merged = withEngine(base, a, "en attente");
    expect(merged.stats).toBeNull();
    expect(merged.statsNote).toBe("Historique insuffisant pour Promu FC");
  });

  it("garde la note par défaut quand le moteur n'a pas encore analysé la rencontre", () => {
    const merged = withEngine(base, null, "en attente");
    expect(merged.engine).toBeNull();
    expect(merged.statsNote).toBe("en attente");
    const ok = withEngine(base, parseEngineOutput(published), "en attente");
    expect(ok.stats).not.toBeNull();
    expect(ok.statsNote).toBeUndefined();
    expect(ok.bestValue?.selection).toBe("home");
  });
});
