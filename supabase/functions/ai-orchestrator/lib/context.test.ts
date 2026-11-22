import { describe, expect, it } from "vitest";
import { buildPromptContext, summarizeOdds, USER_ERROR_MESSAGES } from "./context.ts";

const now = "2026-11-22T10:00:00Z";
const row = (market: string, selection: string, bookmaker: string, odds: number) => ({ market, selection, bookmaker, odds, observed_at: now });

const RAW = {
  match: { id: "m1", competition: "Ligue 1", kickoff_utc: "2026-11-23T19:00:00Z", status: "scheduled", home_team: "ASEC", away_team: "Africa" },
  engine: {
    status: "published",
    engine_version: "gs-engine-4.0.0",
    computed_at: now,
    probabilities_1x2: { home: 0.48, draw: 0.27, away: 0.25 },
    over_2_5: 0.44,
    btts_yes: 0.41,
    expected_goals: { home: 1.4, away: 0.9 },
    uncertainty: "modérée",
    uncertainty_reasons: ["Historique limité"],
    validated_on_history: true,
    history_matches: 420,
  },
  standings: { season: "2026", teams_in_table: 14, rows: [{ team: "ASEC", position: 1 }] },
  recent_form: { home: [{ result: "V" }], away: [] },
  venue_record: { home_team_at_home: { matches: 5 }, away_team_away: null },
  head_to_head: [],
  odds_rows: [row("FT_1X2", "home", "a", 2.0), row("FT_1X2", "draw", "a", 3.4), row("FT_1X2", "away", "a", 4.0), row("FT_1X2", "home", "b", 2.1)],
  absences: null,
  lineups: null,
  data_quality: { score: 67, missing: ["blessures", "compositions", "statistiques_avancees"] },
};

describe("synthèse des cotes", () => {
  it("retire la marge sur les bookmakers complets seulement", () => {
    const s = summarizeOdds(RAW.odds_rows);
    const fair = [1 / 2, 1 / 3.4, 1 / 4];
    const total = fair.reduce((a, b) => a + b, 0);
    expect(s.FT_1X2.bookmakers_complets).toBe(1);
    expect(s.FT_1X2.selections.home).toEqual({
      meilleure_cote: 2.1,
      bookmakers: 2,
      probabilite_sans_marge: Math.round((fair[0] / total) * 1e4) / 1e4,
    });
    expect(s.FT_1X2.marge_moyenne).toBeCloseTo(total - 1, 4);
  });

  it("n'affiche aucune probabilité sans bookmaker complet et ignore les cotes invalides", () => {
    const s = summarizeOdds([row("OU_2.5", "over", "a", 1.9), row("BTTS", "yes", "a", 1.0)]);
    expect(s["OU_2.5"].selections.over).toEqual({ meilleure_cote: 1.9, bookmakers: 1 });
    expect(s["OU_2.5"]).not.toHaveProperty("marge_moyenne");
    expect(s).not.toHaveProperty("BTTS");
  });
});

describe("contexte transmis aux IA", () => {
  it("reprend les données en base et liste les rubriques absentes", () => {
    const { context, meta } = buildPromptContext(RAW);
    expect(meta).toMatchObject({ matchId: "m1", home: "ASEC", away: "Africa", status: "scheduled" });
    expect(context.moteur_statistique).toMatchObject({ probabilites_1x2: RAW.engine.probabilities_1x2, plus_de_2_5_buts: 0.44 });
    expect(context).toHaveProperty("classement");
    expect(context).toHaveProperty("cotes");
    expect(context).not.toHaveProperty("confrontations_directes"); // liste vide : rubrique omise
    expect(context).not.toHaveProperty("absences");
    const missing = context.donnees_indisponibles as string[];
    expect(missing).toContain("Blessures et suspensions");
    expect(missing).toContain("Compositions d'équipe");
    expect(missing.some((m) => m.startsWith("Météo"))).toBe(true);
    expect(context.score_qualite_donnees).toBe(67);
  });

  it("n'utilise pas une sortie du moteur non publiée", () => {
    const { context } = buildPromptContext({ ...RAW, engine: { status: "insufficient_data", probabilities_1x2: null } });
    expect(context).not.toHaveProperty("moteur_statistique");
    expect((context.donnees_indisponibles as string[]).some((m) => m.includes("historique insuffisant"))).toBe(true);
    const none = buildPromptContext({ ...RAW, engine: null });
    expect(none.context.donnees_indisponibles as string[]).toContain("Estimation du moteur statistique (aucune exécution)");
  });

  it("écarte un bloc trop volumineux en le signalant", () => {
    const big = Array.from({ length: 400 }, (_, i) => ({ player: `Joueur ${i}`, reason: "Blessure musculaire" }));
    const { context } = buildPromptContext({ ...RAW, absences: big, lineups: { home: ["A"], away: ["B"] } });
    expect(context).not.toHaveProperty("absences");
    expect(context.compositions).toEqual({ home: ["A"], away: ["B"] });
    expect((context.donnees_indisponibles as string[]).some((m) => m.startsWith("Absences (disponibles mais trop volumineuses"))).toBe(true);
  });

  it("refuse un contexte vide", () => {
    expect(() => buildPromptContext(null)).toThrow(/introuvable/);
  });

  it("propose un message utilisateur pour chaque type d'erreur", () => {
    for (const kind of [
      "auth",
      "rate_limit",
      "timeout",
      "unavailable",
      "invalid_output",
      "refused",
      "bad_request",
      "truncated",
      "missing_config",
    ] as const) {
      expect(USER_ERROR_MESSAGES[kind].length).toBeGreaterThan(10);
      expect(USER_ERROR_MESSAGES[kind]).not.toMatch(/sk-|key=/i);
    }
  });
});
