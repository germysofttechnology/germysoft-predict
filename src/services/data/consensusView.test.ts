import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { consensusSummary, hasConsensusAccess, parseConsensus, parseConsensusSettings, parsePerformance } from "./consensusView";
import { generateDemoDay } from "@/services/demo/generator";
import { DEFAULT_CONSENSUS_SETTINGS } from "@/types/consensus";

const VECTORS = JSON.parse(readFileSync("supabase/tests/consensus_vectors.json", "utf8"));
const row = (payload: unknown) => ({ match_id: "m1", status: "published", payload, created_at: "2026-11-23T10:00:00Z" });

describe("lecture du consensus enregistré", () => {
  it("relit un consensus publié (forme produite par private.consensus_compute)", () => {
    const payload = { ...VECTORS[1].expected, inputs: VECTORS[1].inputs, engineUncertainty: "faible" };
    const r = parseConsensus(row(payload))!;
    expect(r.status).toBe("published");
    expect(r.sources).toEqual(["germysoft-stats", "openai", "anthropic", "deepseek"]);
    expect(r.weights).toHaveLength(4);
    expect(r.confidence).toBe("élevée");
    expect(r.createdAt).toBe("2026-11-23T10:00:00Z");
    expect(r.engineUncertainty).toBe("faible");
  });

  it("relit un consensus insuffisant avec son motif", () => {
    const r = parseConsensus(row(VECTORS[4].expected))!;
    expect(r.status).toBe("insufficient");
    expect(r.reason).toMatch(/moteur statistique/);
    expect(consensusSummary(r)).toBeNull();
  });

  it("écarte une forme inattendue", () => {
    expect(parseConsensus(row(null))).toBeNull();
    expect(parseConsensus(row({ status: "published", probabilities: { home: 2, draw: 0, away: 0 }, weights: [] }))).toBeNull();
    expect(parseConsensus(row({ status: "autre" }))).toBeNull();
  });

  it("résumé : issue favorite, médiane et écart de cette issue", () => {
    const r = parseConsensus(row({ ...VECTORS[3].expected, inputs: [] }))!;
    const s = consensusSummary(r)!;
    expect(s.selection).toBe("home");
    expect(s.probability).toBeCloseTo(r.probabilities!.home, 12);
    expect(s.spread).toBeCloseTo(r.spread!.home, 12);
    expect(s.disagreementLevel).toBe("élevé");
  });
});

describe("méthode", () => {
  it("performance : une ligne par source, zéro sans historique (rien d'inventé)", () => {
    const p = parsePerformance([
      { source: "openai", window_days: 180, n_settled: 12, log_loss: 0.98, brier: 0.6, n_paired: 12, delta_log_loss: -0.01, computed_at: "x" },
    ]);
    expect(p.map((x) => x.source)).toEqual(["germysoft-stats", "openai", "anthropic", "deepseek", "consensus"]);
    expect(p[1]).toMatchObject({ nSettled: 12, deltaLogLoss: -0.01 });
    expect(p[2]).toMatchObject({ nSettled: 0, logLoss: null, deltaLogLoss: null });
  });

  it("réglages : valeurs par défaut pour toute clé absente ou invalide", () => {
    expect(parseConsensusSettings(null)).toEqual(DEFAULT_CONSENSUS_SETTINGS);
    expect(parseConsensusSettings({ tau: 0.1, windowDays: "x" })).toEqual({ ...DEFAULT_CONSENSUS_SETTINGS, tau: 0.1 });
  });

  it("accès : Premium, Expert et administrateurs", () => {
    expect(["free", "starter", "premium", "expert", "admin"].map((r) => hasConsensusAccess(r as never))).toEqual([false, false, true, true, true]);
  });
});

describe("démonstration", () => {
  it("consensus calculé par le vrai algorithme, poids égaux, facteurs des IA fictives", () => {
    const day = generateDemoDay(new Date("2026-11-23T12:00:00Z"));
    const withConsensus = day.dashboard.insights.filter((i) => i.consensusDetail?.status === "published");
    expect(withConsensus.length).toBeGreaterThan(0);
    for (const i of withConsensus) {
      const d = i.consensusDetail!;
      expect(d.weights.every((w) => Math.abs(w.weight - 1 / d.weights.length) < 1e-12)).toBe(true);
      expect(d.sources[0]).toBe("germysoft-stats");
      expect(i.consensus!.probability).toBeCloseTo(d.probabilities![d.favorite!], 12);
    }
    const div = withConsensus.flatMap((i) => i.consensusDetail!.divergences).find((d) => d.source !== "germysoft-stats");
    if (div) expect(div.factors.length).toBeGreaterThan(0);
  });
});
