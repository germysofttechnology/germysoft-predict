import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeConsensus, consensusWeights } from "./consensus";
import { DEFAULT_CONSENSUS_SETTINGS, type ConsensusInput, type SourceBasis } from "@/types/consensus";

interface Vector {
  name: string;
  inputs: ConsensusInput[];
  basis: SourceBasis[];
  engineUncertainty: "faible" | "modérée" | "élevée" | null;
  market: { home: number; draw: number; away: number } | null;
  expected: Record<string, unknown>;
}
const VECTORS: Vector[] = JSON.parse(readFileSync("supabase/tests/consensus_vectors.json", "utf8"));

/** Compare récursivement avec une tolérance numérique (les mêmes cas sont vérifiés côté SQL). */
function close(actual: unknown, expected: unknown, path = "") {
  if (typeof expected === "number") {
    expect(typeof actual, path).toBe("number");
    expect(actual as number, path).toBeCloseTo(expected, 9);
  } else if (Array.isArray(expected)) {
    expect(Array.isArray(actual), path).toBe(true);
    expect((actual as unknown[]).length, path).toBe(expected.length);
    expected.forEach((e, i) => close((actual as unknown[])[i], e, `${path}[${i}]`));
  } else if (expected && typeof expected === "object") {
    for (const [k, v] of Object.entries(expected)) close((actual as Record<string, unknown>)?.[k], v, `${path}.${k}`);
  } else {
    expect(actual, path).toEqual(expected);
  }
}

const p = (home: number, draw: number, away: number) => ({ home, draw, away });
const input = (source: ConsensusInput["source"], probs: ReturnType<typeof p>, extra: Partial<ConsensusInput> = {}): ConsensusInput => ({
  source,
  probabilities: probs,
  over25: null,
  bttsYes: null,
  at: null,
  factors: [],
  ...extra,
});

describe("consensus : cas partagés avec SQL", () => {
  for (const v of VECTORS) {
    it(v.name, () => {
      const r = computeConsensus(v.inputs, v.basis, { engineUncertainty: v.engineUncertainty, market: v.market });
      close(r, v.expected);
    });
  }
});

describe("consensus : propriétés", () => {
  it("poids égaux sans historique, moyenne simple", () => {
    const r = computeConsensus([input("germysoft-stats", p(0.5, 0.3, 0.2)), input("openai", p(0.4, 0.3, 0.3))], []);
    expect(r.weights.map((w) => w.weight)).toEqual([0.5, 0.5]);
    expect(r.probabilities!.home).toBeCloseTo(0.45, 12);
    expect(r.median!.home).toBeCloseTo(0.45, 12);
    expect(r.spread!.home).toBeCloseTo(0.1, 12);
    expect(r.sd!.home).toBeCloseTo(0.1 / Math.SQRT2, 12);
  });

  it("la somme des probabilités et des poids vaut 1", () => {
    const r = computeConsensus(VECTORS[1].inputs, VECTORS[1].basis);
    const q = r.probabilities!;
    expect(q.home + q.draw + q.away).toBeCloseTo(1, 12);
    expect(r.weights.reduce((s, w) => s + w.weight, 0)).toBeCloseTo(1, 12);
  });

  it("une IA meilleure que le moteur gagne du poids, une moins bonne en perd", () => {
    const w = consensusWeights(
      ["germysoft-stats", "openai", "anthropic"],
      [
        { source: "openai", nPaired: 200, deltaLogLoss: -0.02 },
        { source: "anthropic", nPaired: 200, deltaLogLoss: 0.02 },
      ],
    );
    expect(w[1].weight).toBeGreaterThan(w[0].weight);
    expect(w[2].weight).toBeLessThan(w[0].weight);
    expect(w[1].basis).toBe("performance");
  });

  it("historique trop court : performance ignorée", () => {
    const w = consensusWeights(
      ["germysoft-stats", "openai"],
      [{ source: "openai", nPaired: DEFAULT_CONSENSUS_SETTINGS.minPairedMatches - 1, deltaLogLoss: -0.5 }],
    );
    expect(w.map((x) => x.weight)).toEqual([0.5, 0.5]);
    expect(w[1].basis).toBe("égal");
  });

  it("le rétrécissement tend vers la performance brute quand l'historique grandit", () => {
    const small = consensusWeights(["germysoft-stats", "openai"], [{ source: "openai", nPaired: 40, deltaLogLoss: -0.04 }]);
    const large = consensusWeights(["germysoft-stats", "openai"], [{ source: "openai", nPaired: 4000, deltaLogLoss: -0.04 }]);
    expect(large[1].shrunkDelta).toBeLessThan(small[1].shrunkDelta);
    expect(large[1].shrunkDelta).toBeCloseTo(-0.04, 2);
  });

  it("l'ordre des entrées ne change pas le résultat", () => {
    const a = computeConsensus(VECTORS[1].inputs, VECTORS[1].basis);
    const b = computeConsensus([...VECTORS[1].inputs].reverse(), VECTORS[1].basis);
    expect(b.probabilities).toEqual(a.probabilities);
    expect(b.sources).toEqual(["germysoft-stats", "openai", "anthropic", "deepseek"]);
  });

  it("indicateurs secondaires seulement avec au moins deux sources", () => {
    const r = computeConsensus([input("germysoft-stats", p(0.5, 0.3, 0.2), { over25: 0.6 }), input("openai", p(0.45, 0.3, 0.25))], []);
    expect(r.over25).toBeNull();
  });

  it("une entrée invalide est écartée, pas corrigée", () => {
    const r = computeConsensus([input("germysoft-stats", p(0.5, 0.3, 0.2)), input("openai", p(1.2, 0, 0)), input("anthropic", p(0.4, 0.3, 0.3))], []);
    expect(r.sources).toEqual(["germysoft-stats", "anthropic"]);
  });

  it("confiance : désaccord élevé → faible ; accord, moteur sûr et trois sources → élevée", () => {
    const agree = [input("germysoft-stats", p(0.5, 0.3, 0.2)), input("openai", p(0.51, 0.29, 0.2)), input("anthropic", p(0.49, 0.31, 0.2))];
    expect(computeConsensus(agree, [], { engineUncertainty: "faible" }).confidence).toBe("élevée");
    expect(computeConsensus(agree.slice(0, 2), [], { engineUncertainty: "faible" }).confidence).toBe("modérée");
    expect(computeConsensus(agree, [], { engineUncertainty: "élevée" }).confidence).toBe("faible");
  });
});
