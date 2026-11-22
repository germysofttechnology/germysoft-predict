import { describe, expect, it } from "vitest";
import { type AiOutputRow, aiEstimatesFrom, countSuccesses, groupAiOutputs, maxDeviation, parseAiAnalysis } from "./aiView";
import { demoAiAnalyses } from "@/services/demo/aiDemo";
import { generateDemoDay } from "@/services/demo/generator";

const analysis = {
  probabilities: { home: 0.5, draw: 0.3, away: 0.2 },
  over25: 0.55,
  bttsYes: null,
  confidence: "medium",
  keyFactors: ["Forme"],
  risks: ["Compositions inconnues"],
  dataUsed: ["standings"],
  missingData: ["Blessures"],
  summary: "Synthèse de test.",
};

const row = (provider: string, status: "success" | "error", created_at: string, extra: Partial<AiOutputRow> = {}): AiOutputRow => ({
  match_id: "m1",
  provider,
  model: `${provider}-model`,
  status,
  analysis: status === "success" ? analysis : null,
  warnings: [],
  error: status === "error" ? "Service momentanément indisponible." : null,
  latency_ms: 1200,
  prompt_version: "gs-ai-prompt-5.0",
  created_at,
  ...extra,
});

describe("lecture des analyses IA", () => {
  it("relit une analyse valide et écarte une forme inattendue", () => {
    expect(parseAiAnalysis(analysis)).toMatchObject({ over25: 0.55, bttsYes: null, confidence: "medium" });
    expect(parseAiAnalysis({ ...analysis, probabilities: { home: 1.4, draw: 0, away: 0 } })).toBeNull();
    expect(parseAiAnalysis({ ...analysis, confidence: "certaine" })).toBeNull();
    expect(parseAiAnalysis(null)).toBeNull();
  });

  it("garde la dernière réussite et signale seulement un échec plus récent", () => {
    const g = groupAiOutputs(
      [
        row("openai", "success", "2026-11-22T08:00:00Z"),
        row("openai", "error", "2026-11-22T10:00:00Z"),
        row("anthropic", "error", "2026-11-22T07:00:00Z"),
        row("anthropic", "success", "2026-11-22T09:00:00Z"),
        row("deepseek", "error", "2026-11-22T06:00:00Z"),
        row("deepseek", "error", "2026-11-22T05:00:00Z", { error: "ancien" }),
        row("inconnu", "success", "2026-11-22T11:00:00Z"),
        { ...row("openai", "success", "2026-11-22T11:30:00Z"), match_id: "autre" },
      ],
      ["m1"],
    );
    const m = g.m1;
    expect(m.providers.openai.success?.createdAt).toBe("2026-11-22T08:00:00Z");
    expect(m.providers.openai.lastError?.createdAt).toBe("2026-11-22T10:00:00Z");
    expect(m.providers.anthropic.success).not.toBeNull();
    expect(m.providers.anthropic.lastError).toBeNull();
    expect(m.providers.deepseek.success).toBeNull();
    expect(m.providers.deepseek.lastError?.error).toBe("Service momentanément indisponible.");
    expect(m.lastRunAt).toBe("2026-11-22T10:00:00Z");
    expect(countSuccesses(m)).toBe(2);
    expect(g).not.toHaveProperty("autre");
  });

  it("une réussite mal formée n'est pas affichée", () => {
    const g = groupAiOutputs([row("openai", "success", "2026-11-22T08:00:00Z", { analysis: { summary: "x" } })], ["m1"]);
    expect(g.m1.providers.openai.success).toBeNull();
    expect(g.m1.providers.openai.lastError).toBeNull();
  });

  it("alimente les estimations 1X2 des vues existantes", () => {
    const g = groupAiOutputs([row("deepseek", "success", "2026-11-22T08:00:00Z")], ["m1"]);
    expect(aiEstimatesFrom(g.m1)).toEqual([
      { source: "deepseek", probabilities: analysis.probabilities, modelVersion: "deepseek-model", createdAt: "2026-11-22T08:00:00Z" },
    ]);
    expect(aiEstimatesFrom(undefined)).toEqual([]);
  });

  it("mesure l'écart maximal en points", () => {
    expect(maxDeviation({ home: 0.5, draw: 0.3, away: 0.2 }, { home: 0.42, draw: 0.3, away: 0.28 })).toBeCloseTo(8, 6);
  });
});

describe("analyses IA de démonstration", () => {
  it("sont marquées fictives et reprennent les estimations de démonstration", () => {
    const day = generateDemoDay(new Date("2026-11-22T12:00:00Z"));
    const insight = day.dashboard.insights.find((i) => i.aiEstimates.length === 3)!;
    const a = demoAiAnalyses(insight);
    expect(a.fictional).toBe(true);
    expect(countSuccesses(a)).toBe(3);
    const s = a.providers.openai.success!;
    expect(s.analysis!.summary).toMatch(/^Exemple fictif/);
    expect(s.analysis!.probabilities).toEqual(insight.aiEstimates.find((e) => e.source === "openai")!.probabilities);
    expect(demoAiAnalyses(insight)).toEqual(a);
  });
});
