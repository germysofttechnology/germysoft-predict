import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { VALUE_CASES } from "../../../supabase/tests/value_vectors.src";
import { DEFAULT_ALERT_SETTINGS, parseAlertSettings, valueCandidates, valueFlags } from "./valueBets";

const VECTORS = new URL("../../../supabase/tests/value_vectors.json", import.meta.url);

describe("value bets", () => {
  it("dernière cote par bookmaker, meilleure cote, marché sans marge et espérance", () => {
    const [c] = VALUE_CASES;
    const r = valueCandidates(c.markets, c.odds, c.minEv);
    // Alpha : 2,30 puis 2,05 (la dernière compte) ; Beta et Gamma 2,10 → Beta par ordre alphabétique
    const home = r.find((x) => x.selection === "home")!;
    expect(home.odds).toBe(2.1);
    expect(home.bookmaker).toBe("Beta");
    expect(home.expectedValue).toBeCloseTo(0.52 * 2.1 - 1, 12);
    // Marché sans marge : Alpha (2,05 / 3,5 / 3,9) et Beta (2,1 / 3,4 / 4,0) ; Gamma incomplet
    const fairOf = (q: number[]) => q.map((x) => 1 / x / q.reduce((t, y) => t + 1 / y, 0));
    const expected = (fairOf([2.05, 3.5, 3.9])[0] + fairOf([2.1, 3.4, 4.0])[0]) / 2;
    expect(home.marketProbability).toBeCloseTo(expected, 12);
    expect(r.every((x) => x.expectedValue >= 0.03)).toBe(true);
  });

  it("probabilité du marché absente quand aucun bookmaker ne cote toutes les issues", () => {
    const r = valueCandidates(VALUE_CASES[1].markets, VALUE_CASES[1].odds, 0);
    expect(r.find((x) => x.market === "BTTS")?.marketProbability).toBeNull();
    expect(r.find((x) => x.market === "OU_3.5")?.marketProbability).toBeNull();
    expect(r.find((x) => x.market === "OU_2.5" && x.selection === "over")?.marketProbability).not.toBeNull();
  });

  it("ignore DNB, double chance et les cotes invalides", () => {
    const r = valueCandidates(VALUE_CASES[2].markets, VALUE_CASES[2].odds, 0.05);
    expect(r.map((x) => x.market)).toEqual(r.map(() => "FT_1X2"));
    expect(r.every((x) => x.odds > 1)).toBe(true);
  });

  it("drapeaux : écart avec le marché, qualité des données, incertitude", () => {
    expect(valueFlags({ modelProbability: 0.6, marketProbability: 0.4 }, 80, "faible")).toEqual(["edge"]);
    expect(valueFlags({ modelProbability: 0.5, marketProbability: 0.45 }, 30, "élevée")).toEqual(["quality", "uncertainty"]);
    expect(valueFlags({ modelProbability: 0.5, marketProbability: null }, null, null)).toEqual(["quality"]);
    expect(valueFlags({ modelProbability: 0.5, marketProbability: 0.46 }, 70, "modérée")).toEqual([]);
  });

  it("réglages : valeurs par défaut pour les clés absentes ou invalides", () => {
    expect(parseAlertSettings(null)).toEqual(DEFAULT_ALERT_SETTINGS);
    expect(parseAlertSettings({ valueMinEv: 0.08, valueMaxEdge: "x" })).toEqual({ ...DEFAULT_ALERT_SETTINGS, valueMinEv: 0.08 });
  });

  it("vecteurs de parité SQL / TypeScript à jour", () => {
    const vectors = VALUE_CASES.map((c) => ({ ...c, expected: valueCandidates(c.markets, c.odds, c.minEv) }));
    if (process.env.UPDATE_VECTORS === "1") fs.writeFileSync(VECTORS, `${JSON.stringify(vectors, null, 1)}\n`);
    const stored = JSON.parse(fs.readFileSync(VECTORS, "utf8"));
    expect(stored).toEqual(JSON.parse(JSON.stringify(vectors)));
  });
});
