import { describe, expect, it } from "vitest";
import { runEngine } from "../../_shared/engine/index.ts";
import { fictionalTeams, simulateLeague } from "../../_shared/engine/simulate.ts";
import { buildOutputs, parseTrainingData, runStatus, summarizeOdds } from "./build.ts";

const DAY = 86_400_000;

function trainingData() {
  const teams = fictionalTeams(20, 4);
  const { matches } = simulateLeague({ teams, seasons: 2, start: Date.UTC(2024, 7, 10), base: 1.15, homeAdvantage: 1.25, rho: -0.1, seed: 5 });
  const now = matches.at(-1)!.kickoff + 2 * DAY;
  return {
    now,
    raw: {
      competition: { id: "c1", code: "eng-premier-league", name: "Premier League" },
      settings: { simulations: 10000, halfLifeDays: 180, minTeamMatches: 6, priorMatches: 4, horizonDays: 4 },
      models: [
        { id: "poisson", kind: "built-in", enabled: true, label: "Poisson", parameters: {} },
        { id: "gradient-boosting", kind: "built-in", enabled: false, label: "GB", parameters: {} },
      ],
      history: matches.map((m) => [m.id, m.kickoff, m.home, m.away, m.homeGoals, m.awayGoals]),
      fixtures: [
        {
          id: "m1",
          kickoff: now + DAY,
          home: teams[0].name,
          away: teams[1].name,
          home_name: "Domicile A",
          away_name: "Extérieur B",
          data_quality: 72,
        },
        {
          id: "m2",
          kickoff: now + DAY,
          home: teams[2].name,
          away: "nouvelle-equipe",
          home_name: "Domicile C",
          away_name: "Promu D",
          data_quality: null,
        },
      ],
      odds: [
        { match_id: "m1", market: "FT_1X2", selection: "home", bookmaker: "bk1", odds: 2.1, observed_at: "2026-11-21T10:00:00Z" },
        { match_id: "m1", market: "FT_1X2", selection: "draw", bookmaker: "bk1", odds: 3.4, observed_at: "2026-11-21T10:00:00Z" },
        { match_id: "m1", market: "FT_1X2", selection: "away", bookmaker: "bk1", odds: 3.6, observed_at: "2026-11-21T10:00:00Z" },
        { match_id: "m1", market: "FT_1X2", selection: "home", bookmaker: "bk2", odds: 2.2, observed_at: "2026-11-21T10:00:00Z" },
        { match_id: "m1", market: "OU_2.5", selection: "over", bookmaker: "bk1", odds: 1.9, observed_at: "2026-11-21T10:00:00Z" },
      ],
    },
  };
}

describe("préparation des données du moteur", () => {
  it("convertit l'historique et transmet les modèles désactivés", () => {
    const { raw } = trainingData();
    const input = parseTrainingData(raw);
    expect(input.history).toHaveLength(raw.history.length);
    expect(input.history[0]).toMatchObject({ homeGoals: expect.any(Number), kickoff: expect.any(Number) });
    expect(input.fixtures[0]).toMatchObject({ homeName: "Domicile A", dataQuality: 72 });
    expect(input.settings.disabledModels).toEqual(["gradient-boosting"]);
  });

  it("résume les cotes : meilleure cote et probabilité de marché sans marge", () => {
    const q = summarizeOdds(trainingData().raw.odds);
    expect(q.get("FT_1X2|home")).toMatchObject({ best: 2.2, bookmaker: "bk2" });
    const p = q.get("FT_1X2|home")!.marketProbability!;
    const inv = [1 / 2.1, 1 / 3.4, 1 / 3.6];
    expect(p).toBeCloseTo(inv[0] / (inv[0] + inv[1] + inv[2]), 10);
    // Marché incomplet : cote disponible, pas de probabilité sans marge
    expect(q.get("OU_2.5|over")).toMatchObject({ best: 1.9, marketProbability: null });
  });

  it("prépare des enregistrements cohérents pour la base", () => {
    const { raw, now } = trainingData();
    const input = parseTrainingData(raw);
    const result = runEngine({ history: input.history, fixtures: input.fixtures, settings: input.settings, now });
    expect(result.validation.models.some((m) => m.id === "gradient-boosting")).toBe(false);
    const outputs = buildOutputs(result, input.fixtures, input.odds);
    const [o1, o2] = outputs;

    expect(o1.status).toBe("published");
    expect(o1.predictions.map((p) => p.market)).toEqual(expect.arrayContaining(["FT_1X2", "OU_2.5", "BTTS", "DNB"]));
    expect(o1.predictions.some((p) => p.market === "DC")).toBe(false);
    const home = o1.predictions.find((p) => p.market === "FT_1X2" && p.selection === "home")!;
    expect(home.odds_observed).toBe(2.2);
    expect(home.expected_value).toBeCloseTo(home.probability * 2.2 - 1, 4);
    expect(o1.model_estimates.filter((e) => e.model === "ensemble")).toHaveLength(3);
    expect(o1.data_quality).toBe(72);
    expect((o1.payload.context as { validation: { passed: boolean } }).validation.passed).toBe(true);

    expect(o2.status).toBe("insufficient_data");
    expect(o2.predictions).toHaveLength(0);
    expect(o2.model_estimates).toHaveLength(0);
    expect(o2.reason).toContain("Promu D");
    expect(runStatus(result)).toBe("partial");
    // Taille raisonnable pour un stockage JSON
    expect(JSON.stringify(o1.payload).length).toBeLessThan(20_000);
  });
});
