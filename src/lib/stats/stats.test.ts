import { describe, expect, it } from "vitest";
import { footballMarkets, poissonPmf, scoreMatrix } from "./poisson";
import { bookmakerMargin, expectedValue, impliedProbability, removeMarginProportional } from "./odds";
import { brierScore, logLoss } from "./metrics";
import { disagreementLevel, median, spread, weightedMean } from "./consensus";
import { mulberry32, samplePoisson } from "./rng";

describe("Poisson", () => {
  it("pmf correspond aux valeurs connues", () => {
    expect(poissonPmf(0, 1.5)).toBeCloseTo(Math.exp(-1.5), 10);
    expect(poissonPmf(2, 1.5)).toBeCloseTo((Math.exp(-1.5) * 1.5 ** 2) / 2, 10);
  });

  it("la matrice des scores somme à 1", () => {
    const total = scoreMatrix(1.6, 1.1)
      .flat()
      .reduce((s, v) => s + v, 0);
    expect(total).toBeCloseTo(1, 10);
  });

  it("1X2 somme à 1 et l'équipe la plus forte est favorite", () => {
    const m = footballMarkets(2.0, 0.8);
    expect(m.home + m.draw + m.away).toBeCloseTo(1, 10);
    expect(m.home).toBeGreaterThan(m.away);
  });

  it("Over 2.5 cohérent avec la loi de Poisson de la somme", () => {
    // La somme de deux Poisson indépendantes suit une Poisson(λh+λa)
    const lh = 1.4;
    const la = 1.2;
    const l = lh + la;
    const under = [0, 1, 2].reduce((s, k) => s + poissonPmf(k, l), 0);
    expect(footballMarkets(lh, la).over["2.5"]).toBeCloseTo(1 - under, 6);
  });
});

describe("Cotes", () => {
  it("probabilité implicite = 1 / cote", () => {
    expect(impliedProbability(2)).toBe(0.5);
  });

  it("marge du bookmaker", () => {
    expect(bookmakerMargin([1.9, 1.9])).toBeCloseTo(2 / 1.9 - 1, 10);
  });

  it("probabilités sans marge somment à 1", () => {
    const p = removeMarginProportional([2.1, 3.3, 3.6]);
    expect(p.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 10);
  });

  it("EV = p × cote − 1", () => {
    expect(expectedValue(0.55, 2)).toBeCloseTo(0.1, 10);
    expect(expectedValue(0.4, 2)).toBeCloseTo(-0.2, 10);
  });
});

describe("Métriques", () => {
  it("Brier parfait = 0, pire = 2", () => {
    expect(brierScore([1, 0, 0], 0)).toBe(0);
    expect(brierScore([0, 1, 0], 0)).toBe(2);
  });

  it("log loss", () => {
    expect(logLoss([0.5, 0.25, 0.25], 0)).toBeCloseTo(Math.log(2), 10);
  });
});

describe("Consensus", () => {
  it("moyenne pondérée, médiane, écart", () => {
    const e = [
      { model: "a", probability: 0.5, weight: 1 },
      { model: "b", probability: 0.6, weight: 3 },
    ];
    expect(weightedMean(e)).toBeCloseTo(0.575, 10);
    expect(median([0.4, 0.6, 0.5])).toBe(0.5);
    expect(median([0.4, 0.6])).toBe(0.5);
    expect(spread([0.4, 0.6, 0.5])).toBeCloseTo(0.2, 10);
  });

  it("niveau de désaccord", () => {
    expect(disagreementLevel([0.5, 0.51, 0.5]).level).toBe("faible");
    expect(disagreementLevel([0.4, 0.6, 0.5]).level).toBe("élevé");
  });
});

describe("RNG", () => {
  it("déterministe pour une même graine", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it("tirage de Poisson : moyenne empirique proche de λ", () => {
    const rng = mulberry32(7);
    const n = 20000;
    let s = 0;
    for (let i = 0; i < n; i++) s += samplePoisson(rng, 1.7);
    expect(s / n).toBeCloseTo(1.7, 1);
  });
});
