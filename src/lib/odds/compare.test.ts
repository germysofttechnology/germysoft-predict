import { describe, expect, it } from "vitest";
import { compareBookmakers } from "./compare";

const snap = (bookmaker: string, home: number, draw: number, away: number) => ({
  bookmaker,
  home,
  draw,
  away,
  observedAt: "2026-12-20T09:00:00Z",
});

describe("compareBookmakers", () => {
  it("renvoie rien sans cote complète", () => {
    expect(compareBookmakers([])).toEqual({ rows: [], best: null });
  });

  it("trie par marge croissante et calcule la marge implicite", () => {
    const { rows } = compareBookmakers([snap("A", 2.1, 3.3, 3.6), snap("B", 2.0, 3.4, 3.9)]);
    expect(rows.map((r) => r.bookmaker)).toEqual(["B", "A"]);
    expect(rows[0].margin).toBeCloseTo(1 / 2.0 + 1 / 3.4 + 1 / 3.9 - 1, 10);
    expect(rows[0].margin).toBeLessThan(rows[1].margin);
  });

  it("désigne la meilleure cote de chaque issue, avec son bookmaker", () => {
    const { best } = compareBookmakers([snap("A", 2.1, 3.3, 3.6), snap("B", 2.0, 3.4, 3.9)]);
    expect(best?.home.bookmaker).toBe("A");
    expect(best?.draw.bookmaker).toBe("B");
    expect(best?.away.bookmaker).toBe("B");
  });

  it("écarte les cotes invalides au lieu de les comparer", () => {
    const { rows } = compareBookmakers([snap("A", 2.1, 3.3, 3.6), snap("X", 1, 3.3, 3.6), snap("Y", Number.NaN, 3, 3)]);
    expect(rows.map((r) => r.bookmaker)).toEqual(["A"]);
  });
});
