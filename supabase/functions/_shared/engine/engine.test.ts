import { describe, expect, it } from "vitest";
import { fitBoosting, predictBoosting } from "./boosting.ts";
import { fitRho, scoreMatrix, tau } from "./dixonColes.ts";
import { computeIndicators, eloExpected } from "./indicators.ts";
import { fitOrdinalLogistic, predictOrdinal } from "./logistic.ts";
import { deriveMarkets, oneXTwo, reshapeTo1X2 } from "./markets.ts";
import { DAY_MS, logLoss3, mean, mulberry32, type Outcome, outcomeOf, poissonPmf, sampleGamma, samplePoisson, sampleNormal } from "./math.ts";
import { simulateMatch } from "./montecarlo.ts";
import { applyTemperature, cleanHistory, fitTemperature, fitWeights, runEngine } from "./pipeline.ts";
import { expectedGoals, fitRatings } from "./ratings.ts";
import { trainedSoftmaxModel } from "./registry.ts";
import { fictionalTeams, roundRobin, simulateLeague } from "./simulate.ts";
import { resolveSettings } from "./types.ts";

const START = Date.UTC(2023, 7, 10);
const corr = (a: number[], b: number[]) => {
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  a.forEach((v, i) => {
    num += (v - ma) * (b[i] - mb);
    da += (v - ma) ** 2;
    db += (b[i] - mb) ** 2;
  });
  return num / Math.sqrt(da * db);
};

function league(seasons: number, seed = 7, rho = -0.1) {
  const teams = fictionalTeams(20, seed);
  return { teams, ...simulateLeague({ teams, seasons, start: START, base: 1.15, homeAdvantage: 1.25, rho, seed: seed + 1 }) };
}

describe("outils numériques", () => {
  it("la loi de Poisson somme à 1 et les tirages ont la bonne moyenne", () => {
    let s = 0;
    for (let k = 0; k < 40; k++) s += poissonPmf(k, 2.3);
    expect(s).toBeCloseTo(1, 10);
    const rng = mulberry32(1);
    const draws = Array.from({ length: 40_000 }, () => samplePoisson(rng, 1.7));
    expect(mean(draws)).toBeCloseTo(1.7, 1);
  });

  it("la loi Gamma a la moyenne et la variance attendues", () => {
    const rng = mulberry32(2);
    for (const [shape, rate] of [
      [0.6, 1.2],
      [12, 10],
    ]) {
      const d = Array.from({ length: 40_000 }, () => sampleGamma(rng, shape, rate));
      const m = mean(d);
      const v = mean(d.map((x) => (x - m) ** 2));
      expect(m).toBeCloseTo(shape / rate, 1);
      expect(v / (shape / rate ** 2)).toBeGreaterThan(0.9);
      expect(v / (shape / rate ** 2)).toBeLessThan(1.1);
    }
  });

  it("le calendrier aller-retour fait jouer chaque paire deux fois, une fois à domicile", () => {
    const rounds = roundRobin(6);
    expect(rounds).toHaveLength(10);
    const seen = new Set(rounds.flat().map(([h, a]) => `${h}-${a}`));
    expect(seen.size).toBe(30);
  });
});

describe("Poisson bayésien", () => {
  it("retrouve des forces connues et l'avantage du terrain", () => {
    const { teams, matches } = league(3);
    const asOf = matches.at(-1)!.kickoff + DAY_MS;
    const model = fitRatings(matches, { asOf, halfLifeDays: 2000, priorMatches: 2 });
    expect(model.converged).toBe(true);
    const att = teams.map((t) => model.teams.get(t.name)!.attack);
    const def = teams.map((t) => model.teams.get(t.name)!.defence);
    expect(
      corr(
        att,
        teams.map((t) => t.attack),
      ),
    ).toBeGreaterThan(0.85);
    expect(
      corr(
        def,
        teams.map((t) => t.defence),
      ),
    ).toBeGreaterThan(0.85);
    expect(model.homeAdvantage).toBeGreaterThan(1.12);
    expect(model.homeAdvantage).toBeLessThan(1.38);
  });

  it("rapproche de la moyenne une équipe qui a peu joué (a priori)", () => {
    const { matches } = league(1, 11);
    const extra = [0, 1].map((i) => ({
      id: `x${i}`,
      kickoff: START + (i + 1) * DAY_MS,
      home: "Nouvelle",
      away: matches[i].away,
      homeGoals: 5,
      awayGoals: 0,
    }));
    const asOf = matches.at(-1)!.kickoff + DAY_MS;
    const weak = fitRatings([...matches, ...extra], { asOf, halfLifeDays: 2000, priorMatches: 0.5 });
    const strong = fitRatings([...matches, ...extra], { asOf, halfLifeDays: 2000, priorMatches: 8 });
    expect(weak.teams.get("Nouvelle")!.attack).toBeGreaterThan(strong.teams.get("Nouvelle")!.attack);
    expect(strong.teams.get("Nouvelle")!.attack).toBeLessThan(2.2);
  });

  it("ignore les matchs postérieurs à la date d'estimation", () => {
    const { matches } = league(1, 3);
    const asOf = matches[200].kickoff;
    const a = fitRatings(matches, { asOf, halfLifeDays: 180, priorMatches: 4 });
    const altered = matches.map((m, i) => (m.kickoff >= asOf ? { ...m, homeGoals: 9, awayGoals: 0, id: `z${i}` } : m));
    const b = fitRatings(altered, { asOf, halfLifeDays: 180, priorMatches: 4 });
    expect(a.base).toBeCloseTo(b.base, 12);
    expect(expectedGoals(a, matches[0].home, matches[0].away).home).toBeCloseTo(expectedGoals(b, matches[0].home, matches[0].away).home, 12);
  });
});

describe("Dixon-Coles", () => {
  it("la correction conserve une loi de probabilité", () => {
    const m = scoreMatrix(1.6, 1.1, -0.12, 12);
    expect(m.flat().reduce((s, v) => s + v, 0)).toBeCloseTo(1, 10);
    // Somme des corrections nulle avant renormalisation
    const lh = 1.4;
    const la = 0.9;
    const rho = 0.08;
    const adj = [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ].reduce((s, [x, y]) => s + poissonPmf(x, lh) * poissonPmf(y, la) * (tau(x, y, lh, la, rho) - 1), 0);
    expect(adj).toBeCloseTo(0, 12);
  });

  it("estime un ρ négatif quand les scores serrés sont plus fréquents", () => {
    const { matches } = league(5, 21, -0.13);
    const asOf = matches.at(-1)!.kickoff + DAY_MS;
    const ratings = fitRatings(matches, { asOf, halfLifeDays: 5000, priorMatches: 2 });
    const fit = fitRho(matches, ratings, { asOf, halfLifeDays: 5000 });
    expect(fit.rho).toBeLessThan(-0.04);
    expect(fit.rho).toBeGreaterThan(-0.24);
    expect(fit.logLikGain).toBeGreaterThan(0);
  });
});

describe("Elo, régression logistique et boosting", () => {
  it("Elo est symétrique et conserve la somme des notes", () => {
    expect(eloExpected(0)).toBe(0.5);
    expect(eloExpected(100) + eloExpected(-100)).toBeCloseTo(1, 12);
    const { matches } = league(1, 5);
    const ind = computeIndicators(matches, []);
    const total = [...ind.teams.values()].reduce((s, t) => s + t.elo, 0);
    expect(total).toBeCloseTo(1500 * ind.teams.size, 6);
    // Indicateurs calculés avant le match : la première rencontre part de zéro
    expect(ind.samples[0].homeCount).toBe(0);
  });

  it("la régression ordinale retrouve un effet connu", () => {
    const rng = mulberry32(9);
    const X: number[][] = [];
    const y: Outcome[] = [];
    const sig = (z: number) => 1 / (1 + Math.exp(-z));
    for (let i = 0; i < 6000; i++) {
      const x = sampleNormal(rng) * 1.5;
      const pAway = sig(-0.9 - 0.7 * x);
      const pAwayDraw = sig(0.3 - 0.7 * x);
      const u = rng();
      X.push([x]);
      y.push(u < pAway ? 2 : u < pAwayDraw ? 1 : 0);
    }
    const m = fitOrdinalLogistic(X, y, { l2: 0 });
    expect(m.beta[0]).toBeCloseTo(0.7, 1);
    expect(m.theta1).toBeCloseTo(-0.9, 1);
    expect(m.theta2).toBeCloseTo(0.3, 1);
    const p = predictOrdinal(m, [2]);
    expect(p[0]).toBeGreaterThan(p[2]);
    expect(p[0] + p[1] + p[2]).toBeCloseTo(1, 12);
  });

  it("le boosting fait mieux que les fréquences de base sur des données avec signal", () => {
    const rng = mulberry32(13);
    const X: number[][] = [];
    const y: Outcome[] = [];
    for (let i = 0; i < 3000; i++) {
      const a = sampleNormal(rng);
      const b = sampleNormal(rng);
      const lh = Math.exp(0.25 + 0.35 * a);
      const la = Math.exp(0.05 - 0.35 * a + (b > 1 ? 0.3 : 0));
      X.push([a, b, sampleNormal(rng)]);
      y.push(outcomeOf(samplePoisson(rng, lh), samplePoisson(rng, la)));
    }
    const train = 2400;
    const model = fitBoosting(X.slice(0, train), y.slice(0, train));
    const freq = [0, 0, 0];
    y.slice(0, train).forEach((o) => freq[o]++);
    const base = freq.map((f) => f / train);
    const llModel = mean(X.slice(train).map((x, i) => logLoss3(predictBoosting(model, x), y[train + i])));
    const llBase = mean(y.slice(train).map((o) => logLoss3(base, o)));
    expect(llModel).toBeLessThan(llBase - 0.02);
    expect(model.rounds.length).toBeGreaterThan(5);
  });
});

describe("marchés et Monte-Carlo", () => {
  it("dérive des marchés cohérents et ajuste la matrice à une cible 1X2", () => {
    const m = scoreMatrix(1.5, 1.0, -0.08);
    const markets = deriveMarkets(m);
    const get = (market: string, sel: string) => markets.find((x) => x.market === market && x.selection === sel)!.probability;
    expect(get("FT_1X2", "home") + get("FT_1X2", "draw") + get("FT_1X2", "away")).toBeCloseTo(1, 10);
    expect(get("OU_2.5", "over") + get("OU_2.5", "under")).toBeCloseTo(1, 10);
    expect(get("DC", "1X")).toBeCloseTo(get("FT_1X2", "home") + get("FT_1X2", "draw"), 10);
    expect(get("OU_0.5", "over")).toBeGreaterThan(get("OU_1.5", "over"));
    expect(markets.some((x) => x.market === "CORNERS_OU" || x.market === "HT_1X2")).toBe(false);
    const target: [number, number, number] = [0.5, 0.3, 0.2];
    const r = oneXTwo(reshapeTo1X2(m, target));
    r.forEach((v, k) => expect(v).toBeCloseTo(target[k], 10));
  });

  it("les fréquences simulées convergent vers la loi du modèle et sont reproductibles", () => {
    const tight = {
      attack: 1,
      defence: 1,
      attackShape: 1e6,
      attackRate: 1e6,
      defenceShape: 1e6,
      defenceRate: 1e6,
      matches: 99,
      weight: 99,
      lastPlayed: 0,
    };
    const input = { base: 1.2, homeAdvantage: 1.25, rho: -0.1, home: tight, away: tight, iterations: 50_000, seed: 42, parameterDraws: 50 };
    const sim = simulateMatch(input);
    const exact = oneXTwo(scoreMatrix(1.5, 1.2, -0.1, 12));
    expect(Math.abs(sim.outcomes.home - exact[0])).toBeLessThan(4 * sim.standardError.home);
    expect(Math.abs(sim.outcomes.draw - exact[1])).toBeLessThan(4 * sim.standardError.draw);
    expect(simulateMatch(input).outcomes).toEqual(sim.outcomes);
    expect(sim.totalGoals.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 10);
    // Forces quasi certaines : intervalle très étroit
    expect(sim.credible.home[1] - sim.credible.home[0]).toBeLessThan(0.01);
  });

  it("l'incertitude sur les forces élargit les intervalles", () => {
    const loose = { attack: 1, defence: 1, attackShape: 6, attackRate: 6, defenceShape: 6, defenceRate: 6, matches: 4, weight: 4, lastPlayed: 0 };
    const sim = simulateMatch({ base: 1.2, homeAdvantage: 1.25, rho: -0.1, home: loose, away: loose, iterations: 10_000, seed: 1 });
    expect(sim.credible.home[1] - sim.credible.home[0]).toBeGreaterThan(0.15);
  });
});

describe("ensemble et calibration", () => {
  it("les poids favorisent le modèle le plus informatif", () => {
    const rng = mulberry32(5);
    const outcomes: Outcome[] = [];
    const good: [number, number, number][] = [];
    const noise: [number, number, number][] = [];
    for (let i = 0; i < 800; i++) {
      const pHome = 0.2 + 0.6 * rng();
      const p: [number, number, number] = [pHome, (1 - pHome) * 0.45, (1 - pHome) * 0.55];
      const u = rng();
      outcomes.push(u < p[0] ? 0 : u < p[0] + p[1] ? 1 : 2);
      good.push(p);
      noise.push([1 / 3, 1 / 3, 1 / 3]);
    }
    const w = fitWeights([good, noise], outcomes);
    expect(w[0]).toBeGreaterThan(0.75);
    expect(w[0] + w[1]).toBeCloseTo(1, 10);
  });

  it("la température corrige des probabilités trop confiantes", () => {
    const rng = mulberry32(8);
    const preds: [number, number, number][] = [];
    const outcomes: Outcome[] = [];
    for (let i = 0; i < 3000; i++) {
      const pHome = 0.3 + 0.4 * rng();
      const truth: [number, number, number] = [pHome, (1 - pHome) / 2, (1 - pHome) / 2];
      const u = rng();
      outcomes.push(u < truth[0] ? 0 : u < truth[0] + truth[1] ? 1 : 2);
      preds.push(applyTemperature(truth, 0.6)); // trop tranchées
    }
    expect(fitTemperature(preds, outcomes)).toBeGreaterThan(1.3);
  });
});

describe("pipeline complet", () => {
  const { matches, teams } = league(2, 31);
  const last = matches.at(-1)!.kickoff;
  const now = last + 2 * DAY_MS;
  const fixtures = [
    { id: "f1", kickoff: now + DAY_MS, home: teams[0].name, away: teams[1].name, dataQuality: 80 },
    { id: "f2", kickoff: now + DAY_MS, home: teams[2].name, away: "Promu inconnu" },
    { id: "past", kickoff: now - DAY_MS, home: teams[3].name, away: teams[4].name },
  ];

  it("valide, publie et documente les rencontres avec assez de données", () => {
    const res = runEngine({ history: matches, fixtures, now, settings: { simulations: 10_000 } });
    expect(res.quality.kept).toBe(matches.length);
    expect(res.validation.available).toBe(true);
    expect(res.validation.passed).toBe(true);
    expect(res.validation.ensemble!.logLoss).toBeLessThan(res.validation.baseline!.logLoss);
    expect(res.validation.models.find((m) => m.id === "dixon-coles")!.eligible).toBe(true);
    expect(res.fixtures.map((f) => f.fixtureId)).toEqual(["f1", "f2"]); // match passé exclu

    const f1 = res.fixtures[0];
    expect(f1.status).toBe("published");
    const p = f1.probabilities!;
    expect(p.home + p.draw + p.away).toBeCloseTo(1, 10);
    const ft = f1.markets.filter((m) => m.market === "FT_1X2");
    expect(ft.find((m) => m.selection === "home")!.probability).toBeCloseTo(p.home, 10);
    expect(f1.simulation!.iterations).toBe(10_000);
    expect(f1.uncertainty).not.toBeNull();
    expect(f1.models.reduce((s, m) => s + m.weight, 0)).toBeCloseTo(1, 10);
    expect(f1.scoreMatrix!.cells).toHaveLength(7);
  });

  it("refuse de publier sans historique suffisant pour une équipe", () => {
    const res = runEngine({ history: matches, fixtures, now });
    const f2 = res.fixtures[1];
    expect(f2.status).toBe("insufficient_data");
    expect(f2.probabilities).toBeNull();
    expect(f2.markets).toHaveLength(0);
    expect(f2.reasons.join(" ")).toContain("Promu inconnu");
  });

  it("refuse de publier quand le moteur ne peut pas être validé", () => {
    const res = runEngine({ history: matches.slice(0, 120), fixtures, now });
    expect(res.validation.available).toBe(false);
    expect(res.fixtures[0].status).toBe("not_validated");
    expect(res.fixtures[0].probabilities).toBeNull();
    expect(res.fixtures[0].reasons[0]).toContain("Historique insuffisant");
  });

  it("écarte les données invalides et signale pourquoi", () => {
    const dirty = [
      ...matches.slice(0, 50),
      matches[0],
      { ...matches[1], id: "neg", homeGoals: -1 },
      { ...matches[2], id: "same", away: matches[2].home },
      { ...matches[3], id: "future", kickoff: now + DAY_MS },
    ];
    const { clean, report } = cleanHistory(dirty, now);
    expect(clean).toHaveLength(50);
    expect(report.rejected).toEqual({ doublon: 1, "score manquant ou invalide": 1, "équipes invalides": 1, "match pas encore joué": 1 });
  });

  it("accepte un modèle pré-entraîné, validé comme les autres", () => {
    const extra = trainedSoftmaxModel({
      id: "trained-test",
      label: "Test",
      weights: [
        [0.4, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0],
        [-0.4, 0, 0, 0, 0, 0],
      ],
      bias: [0.3, 0, 0],
    })!;
    const res = runEngine({ history: matches, fixtures, now, extraModels: [extra] });
    expect(res.validation.models.some((m) => m.id === "trained-test")).toBe(true);
    expect(trainedSoftmaxModel({ id: "bad", label: "x", weights: [[1]], bias: [0] })).toBeNull();
  });

  it("borne les paramètres et respecte les tailles de simulation autorisées", () => {
    const s = resolveSettings({ simulations: 12345, halfLifeDays: -5, minTeamMatches: 999 });
    expect(s.simulations).toBe(10_000);
    expect(s.halfLifeDays).toBe(30);
    expect(s.minTeamMatches).toBe(30);
    expect(resolveSettings({ simulations: 100_000 }).simulations).toBe(100_000);
  });

  it("tient le budget de calcul d'une Edge Function avec 100 000 tirages", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, kickoff: now + DAY_MS, home: teams[i * 2].name, away: teams[i * 2 + 1].name }));
    const t = Date.now();
    const res = runEngine({ history: matches, fixtures: many, now, settings: { simulations: 100_000 } });
    const elapsed = Date.now() - t;
    expect(res.fixtures.every((f) => f.status === "published")).toBe(true);
    expect(elapsed).toBeLessThan(6000);
    console.info(`Moteur : ${matches.length} matchs, 10 rencontres × 100 000 tirages en ${elapsed} ms`, res.timings);
  });
});
