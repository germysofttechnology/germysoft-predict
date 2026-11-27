import { describe, expect, it } from "vitest";
import { inPlayEstimate, MATCH_MINUTES } from "./inplay";

const xg = { home: 1.6, away: 1.1 };

describe("estimation en direct", () => {
  it("au coup d'envoi : Poisson indépendant sur les buts attendus d'avant-match", () => {
    const e = inPlayEstimate({ expectedGoals: xg, score: { home: 0, away: 0 }, minute: 0 })!;
    const p = (l: number, k: number) => (Math.exp(-l) * l ** k) / [1, 1, 2, 6, 24, 120, 720, 5040, 40320][k];
    let draw = 0;
    for (let k = 0; k <= 8; k++) draw += p(xg.home, k) * p(xg.away, k);
    expect(e.probabilities.draw).toBeCloseTo(draw, 4);
    expect(e.probabilities.home + e.probabilities.draw + e.probabilities.away).toBeCloseTo(1, 12);
    expect(e.remaining).toBe(1);
  });

  it("une équipe qui mène voit sa probabilité augmenter avec le temps", () => {
    const at = (minute: number) => inPlayEstimate({ expectedGoals: xg, score: { home: 0, away: 1 }, minute })!.probabilities.away;
    expect(at(20)).toBeLessThan(at(60));
    expect(at(60)).toBeLessThan(at(85));
    const end = inPlayEstimate({ expectedGoals: xg, score: { home: 0, away: 1 }, minute: MATCH_MINUTES })!;
    expect(end.probabilities.away).toBe(1);
    expect(end.nextGoal.none).toBe(1);
  });

  it("mi-temps : 45e minute ; prolongations et tirs au but non modélisés", () => {
    const ht = inPlayEstimate({ expectedGoals: xg, score: { home: 1, away: 1 }, minute: null, phase: "HT" })!;
    expect(ht.remaining).toBeCloseTo((MATCH_MINUTES - 45) / MATCH_MINUTES, 12);
    expect(inPlayEstimate({ expectedGoals: xg, score: { home: 1, away: 1 }, minute: 105, phase: "ET" })).toBeNull();
    expect(inPlayEstimate({ expectedGoals: xg, score: { home: 1, away: 1 }, minute: null })).toBeNull();
  });

  it("prochain but et buts attendus en fin de match", () => {
    const e = inPlayEstimate({ expectedGoals: xg, score: { home: 2, away: 0 }, minute: 46.5 })!;
    expect(e.nextGoal.home + e.nextGoal.away + e.nextGoal.none).toBeCloseTo(1, 12);
    expect(e.nextGoal.home).toBeGreaterThan(e.nextGoal.away);
    expect(e.expectedFinal.home).toBeCloseTo(2 + 1.6 * 0.5, 12);
  });
});
