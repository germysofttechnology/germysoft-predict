import { describe, expect, it } from "vitest";
import { buildAutopsy, surpriseLevel, type AutopsyInput } from "./autopsy";
import type { HistoryPrediction } from "@/types/history";

const pred = (market: string, selection: string, probability: number, status: HistoryPrediction["status"]): HistoryPrediction => ({
  market,
  selection,
  probability,
  status,
  oddsObserved: null,
  bookmaker: null,
  marketProbability: null,
  closingOdds: null,
  closingMarketProbability: null,
  note: null,
});

const base = (over: Partial<AutopsyInput> = {}): AutopsyInput => ({
  match: {
    id: "m1",
    kickoffAt: "2026-11-20T19:00:00Z",
    status: "finished",
    competition: { id: "c", name: "Premier League" },
    homeTeam: "Domicile FC",
    awayTeam: "Extérieur FC",
    homeScore: 0,
    awayScore: 2,
    decidedIn: "regular",
    regularHome: 0,
    regularAway: 2,
    competitionKind: "league",
  },
  kind: "engine",
  versions: [
    {
      recordedAt: "2026-11-19T10:00:00Z",
      predictions: [pred("FT_1X2", "home", 0.6, "lost"), pred("FT_1X2", "draw", 0.25, "lost"), pred("FT_1X2", "away", 0.15, "won")],
    },
    {
      recordedAt: "2026-11-20T10:00:00Z",
      predictions: [
        pred("FT_1X2", "home", 0.62, "lost"),
        pred("FT_1X2", "draw", 0.26, "lost"),
        pred("FT_1X2", "away", 0.12, "won"),
        pred("OU_2.5", "over", 0.55, "lost"),
        pred("OU_2.5", "under", 0.45, "won"),
      ],
    },
  ],
  engine: {
    expectedGoals: { home: 1.9, away: 0.7 },
    topScores: [{ home: 1, away: 0, probability: 0.12 }],
    scoreMatrix: null,
    uncertaintyLevel: "élevée",
    reasons: [],
  },
  dataQuality: 42,
  odds: { opening: { home: 0.55, draw: 0.27, away: 0.18 }, closing: { home: 0.48, draw: 0.27, away: 0.25 } },
  ai: [
    { source: "openai", probabilities: { home: 0.5, draw: 0.3, away: 0.2 } },
    { source: "anthropic", probabilities: { home: 0.45, draw: 0.3, away: 0.25 } },
  ],
  valueBets: [{ market: "FT_1X2", selection: "home", firstOdds: 1.9, result: "lost" }],
  ...over,
});

describe("autopsie", () => {
  it("seuils de surprise", () => {
    expect(surpriseLevel(0.55)).toBe("expected");
    expect(surpriseLevel(0.27)).toBe("plausible");
    expect(surpriseLevel(0.2)).toBe("surprise");
    expect(surpriseLevel(0.12)).toBe("surprise");
    expect(surpriseLevel(0.11)).toBe("big_surprise");
  });

  it("faits mesurés : verdict, marché, buts attendus, IA, constats", () => {
    const a = buildAutopsy(base());
    expect(a.available).toBe(true);
    expect(a.outcome).toBe("away");
    expect(a.verdict).toMatchObject({ probability: 0.12, level: "surprise", favoriteHit: false, favorite: { selection: "home" } });
    expect(a.scores!.closerThanMarket).toBe(false);
    expect(a.evolution!.towardOutcome).toBeCloseTo(-0.03, 12);
    expect(a.market!.towardOutcome).toBeCloseTo(0.07, 12);
    expect(a.exactScore).toEqual({ probability: null, rank: null });
    expect(a.ai.find((x) => x.closest)!.source).toBe("anthropic");
    expect(a.markets.map((m) => [m.market, m.selection, m.status])).toEqual([
      ["FT_1X2", "home", "lost"],
      ["OU_2.5", "over", "lost"],
    ]);
    expect(a.lessons.join(" ")).toMatch(/incertitude du moteur était annoncée élevée/);
    expect(a.lessons.join(" ")).toMatch(/Qualité des données limitée.*42\/100/);
    expect(a.lessons.join(" ")).toMatch(/marché s'est rapproché de l'issue réelle \(\+7,0 pts\)/);
    expect(a.lessons.join(" ")).toMatch(/marché à la clôture était plus proche/);
    expect(a.lessons[a.lessons.length - 1]).toMatch(/Performance Lab/);
    // Aucune cause inventée
    expect(a.lessons.join(" ")).not.toMatch(/bless|arbitr|tactique|météo/i);
  });

  it("prolongation : réglée sur 90 minutes, mentionné", () => {
    const m = {
      ...base().match,
      homeScore: 2,
      awayScore: 1,
      decidedIn: "extra_time" as const,
      regularHome: 1,
      regularAway: 1,
      competitionKind: "cup",
    };
    const a = buildAutopsy(base({ match: m }));
    expect(a.outcome).toBe("draw");
    expect(a.score).toMatchObject({ home: 1, away: 1, finalHome: 2, finalAway: 1 });
    expect(a.lessons.join(" ")).toMatch(/score à 90 minutes/);
  });

  it("indisponible : annulée, à venir, non réglable", () => {
    expect(buildAutopsy(base({ match: { ...base().match, status: "cancelled" } })).reason).toMatch(/annulée/);
    expect(buildAutopsy(base({ match: { ...base().match, status: "scheduled" } })).reason).toMatch(/après le résultat officiel/);
    const cup = { ...base().match, decidedIn: null, regularHome: null, regularAway: null, competitionKind: "cup" };
    const a = buildAutopsy(base({ match: cup }));
    expect(a.available).toBe(false);
    expect(a.reason).toMatch(/non confirmée/);
  });
});
