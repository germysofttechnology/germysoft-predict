import { describe, expect, it } from "vitest";
import { scoreMatrix } from "../engine/dixonColes.ts";
import { compactMatrix, deriveMarkets } from "../engine/markets.ts";
import {
  buildModel,
  buildQuotes,
  decodeLegs,
  encodeLegs,
  evaluate,
  expectedGoalsOf,
  generate,
  type GenerateOptions,
  jointProbability,
  type LegSpec,
  type MatchModel,
  parseGenerate,
  parseSimulate,
  predicateFor,
  relationOf,
  selectionsOf,
  simulate,
  tiltMatrix,
  wilson,
} from "./index.ts";

function model(id: string, lh: number, la: number, odds: { market: string; selection: string; bookmaker: string; odds: number }[] = []): MatchModel {
  const full = scoreMatrix(lh, la, -0.05, 10);
  const m = buildModel({
    matchId: id,
    kickoff: "2026-11-24T19:00:00Z",
    status: "scheduled",
    home: `Domicile ${id}`,
    away: `Extérieur ${id}`,
    competition: "Ligue test",
    dataQuality: 80,
    engine: {
      status: "published",
      engineVersion: "test",
      uncertainty: "modérée",
      expectedGoals: { home: lh, away: la },
      scoreMatrix: compactMatrix(full, 6),
    },
    oddsRows: odds,
  });
  if (!m) throw new Error("model");
  return m;
}

const A = model("a", 1.7, 0.9, [
  { market: "FT_1X2", selection: "home", bookmaker: "Alpha", odds: 1.8 },
  { market: "FT_1X2", selection: "draw", bookmaker: "Alpha", odds: 3.8 },
  { market: "FT_1X2", selection: "away", bookmaker: "Alpha", odds: 4.6 },
  { market: "FT_1X2", selection: "home", bookmaker: "Beta", odds: 1.85 },
  { market: "OU_2.5", selection: "over", bookmaker: "Alpha", odds: 1.9 },
  { market: "OU_2.5", selection: "under", bookmaker: "Alpha", odds: 1.95 },
]);
const B = model("b", 1.2, 1.3, [
  { market: "FT_1X2", selection: "home", bookmaker: "Alpha", odds: 2.9 },
  { market: "FT_1X2", selection: "draw", bookmaker: "Alpha", odds: 3.2 },
  { market: "FT_1X2", selection: "away", bookmaker: "Alpha", odds: 2.6 },
  { market: "BTTS", selection: "yes", bookmaker: "Alpha", odds: 1.75 },
  { market: "BTTS", selection: "no", bookmaker: "Alpha", odds: 2.05 },
]);
const C = model("c", 2.1, 0.7);
const models = new Map([A, B, C].map((m) => [m.matchId, m]));
const leg = (matchId: string, market: string, selection: string): LegSpec => ({ matchId, market, selection });

describe("sélections et matrice", () => {
  it("retrouve les probabilités du moteur à partir de la matrice compacte", () => {
    const full = scoreMatrix(1.7, 0.9, -0.05, 10);
    const ref = deriveMarkets(full);
    for (const r of ref) {
      const f = predicateFor(r.market, r.selection);
      if (!f) continue;
      // La masse hors matrice 0..6 est minime : écart inférieur à 0,5 point
      expect(Math.abs(jointProbability(A.cells, [f]) - r.probability)).toBeLessThan(0.005);
    }
  });

  it("refuse les marchés non décidés par le score final", () => {
    expect(predicateFor("DNB", "home")).toBeNull();
    expect(predicateFor("OU_5.5", "over")).toBeNull();
    expect(predicateFor("TEAM_GOALS_HOME", "over_3.5")).toBeNull();
    expect(predicateFor("CS", "1-0")).not.toBeNull();
  });

  it("chaque famille couvre des issues dont les probabilités se complètent", () => {
    const sum = (market: string) =>
      selectionsOf(market === "FT_1X2" ? "1X2" : "BTTS").reduce((s, x) => s + jointProbability(A.cells, [predicateFor(x.market, x.selection)!]), 0);
    expect(sum("FT_1X2")).toBeCloseTo(1, 9);
    expect(sum("BTTS")).toBeCloseTo(1, 9);
    const cs = selectionsOf("CS").reduce((s, x) => s + jointProbability(A.cells, [predicateFor(x.market, x.selection)!]), 0);
    expect(cs).toBeGreaterThan(0.95);
    expect(cs).toBeLessThan(1);
  });

  it("encode et décode les sélections pour une URL", () => {
    const legs = [leg("a", "FT_1X2", "home"), leg("b", "OU_2.5", "over"), leg("c", "TEAM_GOALS_HOME", "over_1.5")];
    expect(decodeLegs(encodeLegs(legs))).toEqual(legs);
    expect(decodeLegs("a:DNB:home,b:BTTS:yes")).toEqual([leg("b", "BTTS", "yes")]);
  });

  it("refuse une matrice non publiée ou incomplète", () => {
    const src = { matchId: "x", kickoff: "", status: "scheduled", home: "", away: "", competition: "" };
    expect(buildModel({ ...src, engine: null })).toBeNull();
    expect(buildModel({ ...src, engine: { status: "insufficient_data", scoreMatrix: compactMatrix(scoreMatrix(1, 1), 6) } })).toBeNull();
    expect(buildModel({ ...src, engine: { status: "published", scoreMatrix: { cells: [[0.5]] } } })).toBeNull();
  });
});

describe("cotes", () => {
  it("garde la dernière cote de chaque bookmaker et la meilleure entre bookmakers", () => {
    const q = buildQuotes([
      { market: "FT_1X2", selection: "home", bookmaker: "Alpha", odds: 2.5, observed_at: "2026-11-23T10:00:00Z" },
      { market: "FT_1X2", selection: "home", bookmaker: "Alpha", odds: 2.1, observed_at: "2026-11-23T12:00:00Z" },
      { market: "FT_1X2", selection: "home", bookmaker: "Beta", odds: 2.2, observed_at: "2026-11-23T11:00:00Z" },
      { market: "DNB", selection: "home", bookmaker: "Beta", odds: 1.5 },
    ]);
    expect(q["FT_1X2|home"]).toMatchObject({ best: 2.2, bookmaker: "Beta", fair: null });
    expect(q["DNB|home"]).toBeUndefined();
  });

  it("calcule la probabilité sans marge seulement si toutes les issues sont cotées", () => {
    const fair = A.quotes["FT_1X2|home"].fair!;
    const inv = [1 / 1.8, 1 / 3.8, 1 / 4.6];
    expect(fair).toBeCloseTo(inv[0] / (inv[0] + inv[1] + inv[2]), 9);
    expect(A.quotes["FT_1X2|home"].best).toBe(1.85);
  });
});

describe("évaluation", () => {
  it("rencontres différentes : produit des probabilités, cote et espérance du combiné", () => {
    const r = evaluate(models, [leg("a", "FT_1X2", "home"), leg("b", "BTTS", "yes")]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = r.combination;
    expect(c.probability).toBeCloseTo(c.legs[0].probability * c.legs[1].probability, 12);
    expect(c.offeredOdds).toBeCloseTo(1.85 * 1.75, 9);
    expect(c.expectedValue).toBeCloseTo(c.probability * 1.85 * 1.75 - 1, 9);
    expect(c.marketProbability).not.toBeNull();
    expect(c.sameMatch).toBe(false);
    expect(c.warnings.some((w) => w.includes("bookmakers différents"))).toBe(true);
  });

  it("même rencontre : probabilité jointe exacte, différente du produit, sans cote de combiné", () => {
    const r = evaluate(models, [leg("a", "FT_1X2", "home"), leg("a", "OU_2.5", "over")]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = r.combination;
    expect(c.sameMatch).toBe(true);
    expect(c.offeredOdds).toBeNull();
    expect(c.expectedValue).toBeNull();
    expect(Math.abs(c.probability - c.independentProbability)).toBeGreaterThan(0.005);
    expect(c.correlations[0].relation).toBe("positive");
  });

  it("refuse les sélections incompatibles et signale les redondances", () => {
    const bad = evaluate(models, [leg("a", "FT_1X2", "home"), leg("a", "FT_1X2", "away")]);
    expect(bad.ok).toBe(false);
    const bad2 = evaluate(models, [leg("a", "OU_1.5", "under"), leg("a", "BTTS", "yes"), leg("a", "FT_1X2", "home")]);
    expect(bad2.ok).toBe(false);
    const red = evaluate(models, [leg("a", "FT_1X2", "home"), leg("a", "DC", "1X")]);
    expect(red.ok).toBe(true);
    if (red.ok) {
      expect(red.combination.correlations[0].relation).toBe("implied");
      expect(red.combination.probability).toBeCloseTo(red.combination.legs[0].probability, 12);
    }
  });

  it("refuse les rencontres sans estimation, les doublons et les sélections inconnues", () => {
    expect(evaluate(models, [leg("z", "FT_1X2", "home")]).ok).toBe(false);
    expect(evaluate(models, [leg("a", "FT_1X2", "home"), leg("a", "FT_1X2", "home")]).ok).toBe(false);
    expect(evaluate(models, [leg("a", "DNB", "home")]).ok).toBe(false);
    expect(evaluate(models, []).ok).toBe(false);
  });

  it("qualifie les relations entre deux événements", () => {
    expect(relationOf(0.5, 0.5, 0).relation).toBe("exclusive");
    expect(relationOf(0.3, 0.6, 0.3).relation).toBe("implied");
    expect(relationOf(0.5, 0.5, 0.25).relation).toBe("weak");
    expect(relationOf(0.5, 0.5, 0.4).relation).toBe("positive");
    expect(relationOf(0.5, 0.5, 0.1).relation).toBe("negative");
  });
});

describe("générateur", () => {
  const base: GenerateOptions = {
    matchIds: ["a", "b", "c"],
    families: ["1X2", "DC", "OU", "BTTS"],
    minLegs: 2,
    maxLegs: 3,
    minLegProbability: 0.3,
    minCombinationProbability: 0,
    allowSameMatch: false,
    objective: "probability",
    mode: "exhaustive",
    limit: 10,
  };

  it("trie par probabilité, respecte les contraintes et une rencontre par sélection", () => {
    const r = generate(models, base);
    expect(r.combinations.length).toBe(10);
    for (let i = 1; i < r.combinations.length; i++) expect(r.combinations[i - 1].probability).toBeGreaterThanOrEqual(r.combinations[i].probability);
    for (const c of r.combinations) {
      expect(c.legs.length).toBeGreaterThanOrEqual(2);
      expect(c.legs.length).toBeLessThanOrEqual(3);
      expect(c.sameMatch).toBe(false);
      expect(c.legs.every((l) => l.probability >= 0.3)).toBe(true);
    }
  });

  it("le mode optimisé retrouve les mêmes meilleures combinaisons sur un petit ensemble", () => {
    const ex = generate(models, { ...base, allowSameMatch: true, maxLegs: 4 });
    const opt = generate(models, { ...base, allowSameMatch: true, maxLegs: 4, mode: "optimized" });
    expect(opt.mode).toBe("optimized");
    expect(opt.combinations.map((c) => c.key)).toEqual(ex.combinations.map((c) => c.key));
  });

  it("n'associe jamais deux sélections incompatibles ou redondantes d'une même rencontre", () => {
    const r = generate(models, { ...base, allowSameMatch: true, maxLegs: 4, limit: 25 });
    for (const c of r.combinations) {
      expect(c.correlations.every((x) => x.relation !== "exclusive" && x.relation !== "implied")).toBe(true);
    }
  });

  it("objectif espérance : uniquement des sélections cotées, rencontres distinctes", () => {
    const r = generate(models, { ...base, objective: "expected_value", allowSameMatch: true });
    expect(r.combinations.length).toBeGreaterThan(0);
    for (let i = 0; i < r.combinations.length; i++) {
      const c = r.combinations[i];
      expect(c.offeredOdds).not.toBeNull();
      expect(c.sameMatch).toBe(false);
      if (i > 0) expect(r.combinations[i - 1].expectedValue!).toBeGreaterThanOrEqual(c.expectedValue!);
    }
  });

  it("objectif cote visée : cote du combiné au moins égale à la cible", () => {
    const r = generate(models, { ...base, objective: "target_odds", targetOdds: 4 });
    expect(r.combinations.length).toBeGreaterThan(0);
    expect(r.combinations.every((c) => c.offeredOdds! >= 4)).toBe(true);
  });

  it("probabilité maximale par sélection : les sélections quasi certaines sont écartées", () => {
    const all = generate(models, { ...base, families: ["OU"] });
    expect(all.combinations[0].legs.some((l) => l.probability > 0.9)).toBe(true);
    const capped = generate(models, { ...base, families: ["OU"], maxLegProbability: 0.9 });
    expect(capped.combinations.length).toBeGreaterThan(0);
    expect(capped.combinations.every((c) => c.legs.every((l) => l.probability <= 0.9))).toBe(true);
    expect(
      parseGenerate({ matchIds: ["11111111-2222-4333-8444-555555555555"], families: ["1X2"], minLegProbability: 0.5, maxLegProbability: 0.4 }).ok,
    ).toBe(false);
  });

  it("probabilité minimale de la combinaison et ensemble vide", () => {
    const r = generate(models, { ...base, minCombinationProbability: 0.5 });
    expect(r.combinations.every((c) => c.probability >= 0.5)).toBe(true);
    const none = generate(models, { ...base, minLegProbability: 0.99 });
    expect(none.combinations).toEqual([]);
    expect(none.notes.join(" ")).toContain("Aucune sélection");
  });

  it("le mode automatique passe en recherche optimisée quand l'espace est trop grand", () => {
    const many = new Map<string, MatchModel>();
    for (let i = 0; i < 12; i++) many.set(`m${i}`, model(`m${i}`, 1 + i * 0.08, 1.4 - i * 0.04));
    const r = generate(many, { ...base, matchIds: [...many.keys()], families: ["1X2", "DC", "OU", "BTTS", "TEAM_GOALS"], maxLegs: 8, mode: "auto" });
    expect(r.mode).toBe("optimized");
    expect(r.combinations.length).toBe(10);
  });
});

describe("simulation", () => {
  const legs = [leg("a", "FT_1X2", "home"), leg("b", "BTTS", "yes"), leg("c", "OU_1.5", "over")];

  it("la fréquence simulée est proche de la probabilité exacte", () => {
    const r = simulate(models, { legs, iterations: 50_000, seed: 42 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.result;
    expect(s.hits).toBeGreaterThan(0);
    expect(Math.abs(s.frequency - s.exactProbability)).toBeLessThan(0.01);
    expect(s.winningLegs.reduce((a, b) => a + b, 0)).toBe(50_000);
    expect(s.winningLegs[3]).toBe(s.hits);
    for (const l of s.legs) expect(Math.abs(l.frequency - l.exact)).toBeLessThan(0.01);
    expect(s.isScenario).toBe(false);
  });

  it("est reproductible avec la même graine", () => {
    const a = simulate(models, { legs, iterations: 10_000, seed: 7 });
    const b = simulate(models, { legs, iterations: 10_000, seed: 7 });
    expect(a.ok && b.ok && a.result.hits === b.result.hits).toBe(true);
  });

  it("couvre la probabilité exacte avec l'intervalle à 95 % dans la grande majorité des cas", () => {
    let covered = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const r = simulate(models, { legs, iterations: 2_000, seed });
      if (r.ok && r.result.withinCi) covered++;
    }
    expect(covered).toBeGreaterThanOrEqual(34);
  });

  it("même rencontre : la simulation reproduit la corrélation", () => {
    const r = simulate(models, { legs: [leg("a", "FT_1X2", "home"), leg("a", "OU_2.5", "over")], iterations: 50_000, seed: 3 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.abs(r.result.frequency - r.result.exactProbability)).toBeLessThan(0.01);
  });

  it("scénario : plus de buts attendus pour l'extérieur augmente la probabilité des deux équipes qui marquent", () => {
    const r = simulate(models, { legs: [leg("b", "BTTS", "yes")], iterations: 20_000, seed: 5, scenario: [{ matchId: "b", home: 1, away: 1.4 }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.result.isScenario).toBe(true);
    expect(r.result.exactProbability).toBeGreaterThan(r.result.baselineProbability);
    expect(r.result.scenario[0].expectedGoals.away).toBeGreaterThan(r.result.scenario[0].baseline.away);
  });

  it("refuse un nombre de tirages hors bornes", () => {
    expect(simulate(models, { legs, iterations: 500 }).ok).toBe(false);
    expect(simulate(models, { legs, iterations: 200_000 }).ok).toBe(false);
  });

  it("intervalle de Wilson", () => {
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeCloseTo(0.4038, 3);
    expect(hi).toBeCloseTo(0.5962, 3);
    expect(wilson(0, 100)[0]).toBe(0);
  });

  it("l'inclinaison de la matrice déplace les buts attendus", () => {
    const base = expectedGoalsOf(A.cells);
    const t = expectedGoalsOf(tiltMatrix(A.cells, 1.3, 0.8));
    expect(t.home).toBeGreaterThan(base.home);
    expect(t.away).toBeLessThan(base.away);
    const sum = tiltMatrix(A.cells, 1.3, 0.8)
      .flat()
      .reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 12);
  });
});

describe("validation des requêtes", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  it("accepte une requête valide avec les valeurs par défaut", () => {
    const r = parseGenerate({ matchIds: [id], families: ["1X2"] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ minLegs: 2, maxLegs: 4, objective: "probability", mode: "auto", limit: 10, allowSameMatch: false });
  });

  it("refuse les valeurs hors bornes", () => {
    expect(parseGenerate({ matchIds: ["pas-un-uuid"], families: ["1X2"] }).ok).toBe(false);
    expect(parseGenerate({ matchIds: ["demo-1"], families: ["1X2"] }, false).ok).toBe(true);
    expect(parseGenerate({ matchIds: [id], families: ["CORNERS"] }).ok).toBe(false);
    expect(parseGenerate({ matchIds: [id], families: ["1X2"], minLegs: 1 }).ok).toBe(false);
    expect(parseGenerate({ matchIds: [id], families: ["1X2"], maxLegs: 9 }).ok).toBe(false);
    expect(parseGenerate({ matchIds: [id], families: ["1X2"], objective: "target_odds" }).ok).toBe(false);
    expect(parseGenerate({ matchIds: [id], families: ["1X2"], minLegProbability: "0.5" }).ok).toBe(false);
    expect(parseGenerate({ matchIds: Array.from({ length: 21 }, () => id), families: ["1X2"] }).ok).toBe(false);
  });

  it("valide les simulations et les scénarios", () => {
    expect(parseSimulate({ legs: [{ matchId: id, market: "FT_1X2", selection: "home" }], iterations: 10_000 }).ok).toBe(true);
    expect(parseSimulate({ legs: [{ matchId: id, market: "FT_1X2", selection: "home" }], iterations: 10_000.5 }).ok).toBe(false);
    expect(parseSimulate({ legs: [{ matchId: id, market: "DNB", selection: "home" }] }).ok).toBe(false);
    expect(parseSimulate({ legs: [{ matchId: id, market: "BTTS", selection: "yes" }], scenario: [{ matchId: id, home: 2, away: 1 }] }).ok).toBe(
      false,
    );
    expect(parseSimulate({ legs: [{ matchId: id, market: "BTTS", selection: "yes" }], seed: -1 }).ok).toBe(false);
  });
});
