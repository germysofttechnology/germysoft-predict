import { describe, expect, it } from "vitest";
import { buildDashboard, buildInsights, buildOddsAlerts, parseDataQuality, pickOdds, type MatchRow, type OddsRow } from "./liveBuilders";

const row = (id: string, over: Partial<MatchRow> = {}): MatchRow => ({
  id,
  sport_id: "football",
  kickoff_at: "2026-11-22T15:00:00Z",
  status: "scheduled",
  home_score: null,
  away_score: null,
  data_quality: { score: 37, available: ["forme", "confrontations", "domicile_exterieur"], missing: ["cotes"], computed_at: "2026-11-21T10:00:00Z" },
  last_synced_at: "2026-11-21T10:05:00Z",
  competition: { id: "c1", code: "civ-ligue-1", name: "Ligue 1 Côte d'Ivoire", country: "Côte d'Ivoire", sport_id: "football" },
  home: { id: "t1", name: "ASEC Mimosas", short_name: null },
  away: { id: "t2", name: "Africa Sports", short_name: "AFR" },
  ...over,
});

const o = (match: string, sel: string, book: string, odds: number, at: string, opening = false): OddsRow => ({
  match_id: match,
  selection: sel,
  bookmaker: book,
  odds,
  observed_at: at,
  is_opening: opening,
});

describe("liveBuilders", () => {
  it("qualité des données : lit le calcul serveur sans rien compléter", () => {
    const q = parseDataQuality({ score: 37, available: ["forme", "inconnu"] }, null);
    expect(q.available).toEqual(["forme"]);
    expect(q.missing).toContain("cotes");
    expect(parseDataQuality({}, null).score).toBe(0);
  });

  it("cotes : retient le bookmaker complet le plus récent et son ouverture", () => {
    const rows = [
      o("m", "home", "A", 2.0, "2026-11-21T08:00:00Z", true),
      o("m", "draw", "A", 3.2, "2026-11-21T08:00:00Z", true),
      o("m", "away", "A", 3.8, "2026-11-21T08:00:00Z", true),
      o("m", "home", "A", 1.8, "2026-11-21T16:00:00Z"),
      o("m", "draw", "A", 3.4, "2026-11-21T16:00:00Z"),
      o("m", "away", "A", 4.4, "2026-11-21T16:00:00Z"),
      o("m", "home", "B", 1.9, "2026-11-21T17:00:00Z"), // incomplet : ignoré
    ];
    const { current, opening } = pickOdds(rows);
    expect(current).toMatchObject({ bookmaker: "A", home: 1.8, away: 4.4 });
    expect(opening).toMatchObject({ home: 2.0 });
  });

  it("insight : aucune probabilité inventée, raison affichée, marché sans marge calculé", () => {
    const [i] = buildInsights(
      [row("m")],
      [
        o("m", "home", "A", 2, "2026-11-21T08:00:00Z"),
        o("m", "draw", "A", 3.5, "2026-11-21T08:00:00Z"),
        o("m", "away", "A", 4, "2026-11-21T08:00:00Z"),
      ],
      "Moteur statistique en phase 4",
    );
    expect(i.stats).toBeNull();
    expect(i.statsNote).toBe("Moteur statistique en phase 4");
    expect(i.marketProbabilities!.home + i.marketProbabilities!.draw + i.marketProbabilities!.away).toBeCloseTo(1, 10);
    expect(i.bookmakerMargin).toBeCloseTo(1 / 2 + 1 / 3.5 + 1 / 4 - 1, 10);
    expect(i.match.home.shortName).toBe("AM");
    expect(i.match.away.shortName).toBe("AFR");
  });

  it("alertes de cotes et tableau de bord", () => {
    const rows = [
      o("m", "home", "A", 2.0, "2026-11-21T08:00:00Z", true),
      o("m", "draw", "A", 3.2, "2026-11-21T08:00:00Z", true),
      o("m", "away", "A", 3.8, "2026-11-21T08:00:00Z", true),
      o("m", "home", "A", 1.8, "2026-11-21T16:00:00Z"),
      o("m", "draw", "A", 3.25, "2026-11-21T16:00:00Z"),
      o("m", "away", "A", 4.4, "2026-11-21T16:00:00Z"),
    ];
    const insights = buildInsights([row("m"), row("n", { competition: null })], rows, "x");
    expect(insights).toHaveLength(1); // ligne incomplète ignorée
    const alerts = buildOddsAlerts(insights);
    expect(alerts.map((a) => a.selection).sort()).toEqual(["away", "home"]);
    const d = buildDashboard(insights);
    expect(d.summary).toMatchObject({ matchesToday: 1, predictionsAvailable: 0, valueBets: 0 });
    expect(d.byCompetition[0]).toMatchObject({ matches: 1, predictions: 0 });
    expect(d.performance).toEqual([]);
    expect(d.dataQuality.averageScore).toBe(37);
  });
});
