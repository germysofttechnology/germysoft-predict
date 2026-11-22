import { AI_PROVIDER_ORDER, type AiAnalysisContent, type AiProvider, type AiProviderResult, type MatchAiAnalyses } from "@/types/ai";
import type { ModelEstimate1X2, OneXTwo } from "@/types/domain";

/** Ligne de public.ai_outputs telle que lue par l'interface. */
export interface AiOutputRow {
  match_id: string;
  provider: string;
  model: string;
  status: string;
  analysis: unknown;
  warnings: unknown;
  error: string | null;
  latency_ms: number | null;
  prompt_version: string;
  created_at: string;
}

const isProb = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Relit une analyse enregistrée ; toute forme inattendue est écartée plutôt qu'affichée. */
export function parseAiAnalysis(raw: unknown): AiAnalysisContent | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const p = (r.probabilities ?? {}) as Record<string, unknown>;
  if (!isProb(p.home) || !isProb(p.draw) || !isProb(p.away)) return null;
  const confidence = r.confidence === "low" || r.confidence === "medium" || r.confidence === "high" ? r.confidence : null;
  if (!confidence || typeof r.summary !== "string") return null;
  return {
    probabilities: { home: p.home, draw: p.draw, away: p.away },
    over25: isProb(r.over25) ? r.over25 : null,
    bttsYes: isProb(r.bttsYes) ? r.bttsYes : null,
    confidence,
    keyFactors: strings(r.keyFactors),
    risks: strings(r.risks),
    dataUsed: strings(r.dataUsed),
    missingData: strings(r.missingData),
    summary: r.summary,
  };
}

function toResult(row: AiOutputRow): AiProviderResult | null {
  if (!(AI_PROVIDER_ORDER as string[]).includes(row.provider)) return null;
  const analysis = row.status === "success" ? parseAiAnalysis(row.analysis) : null;
  if (row.status === "success" && !analysis) return null;
  return {
    provider: row.provider as AiProvider,
    model: row.model,
    status: analysis ? "success" : "error",
    analysis,
    error: analysis ? null : (row.error ?? "Analyse indisponible."),
    createdAt: row.created_at,
    latencyMs: row.latency_ms,
    promptVersion: row.prompt_version,
    warnings: strings(row.warnings),
  };
}

export const emptyAiAnalyses = (matchId: string, fictional = false): MatchAiAnalyses => ({
  matchId,
  providers: {
    openai: { success: null, lastError: null },
    anthropic: { success: null, lastError: null },
    deepseek: { success: null, lastError: null },
  },
  lastRunAt: null,
  fictional,
});

/**
 * Regroupe les sorties par rencontre et par fournisseur : dernière réussite,
 * et dernier échec seulement s'il est plus récent que cette réussite.
 */
export function groupAiOutputs(rows: readonly AiOutputRow[], matchIds: readonly string[]): Record<string, MatchAiAnalyses> {
  const out: Record<string, MatchAiAnalyses> = {};
  for (const id of matchIds) out[id] = emptyAiAnalyses(id);
  const sorted = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const row of sorted) {
    const m = out[row.match_id];
    const r = toResult(row);
    if (!m || !r) continue;
    if (!m.lastRunAt) m.lastRunAt = r.createdAt;
    const slot = m.providers[r.provider];
    if (r.status === "success") {
      if (!slot.success) slot.success = r;
    } else if (!slot.success && !slot.lastError) {
      slot.lastError = r;
    }
  }
  return out;
}

/** Estimations 1X2 des IA pour les vues existantes (tableau de bord, fiche match). */
export function aiEstimatesFrom(analyses: MatchAiAnalyses | undefined): ModelEstimate1X2[] {
  if (!analyses) return [];
  return AI_PROVIDER_ORDER.flatMap((p) => {
    const s = analyses.providers[p].success;
    return s?.analysis ? [{ source: p, probabilities: s.analysis.probabilities, modelVersion: s.model, createdAt: s.createdAt }] : [];
  });
}

export const countSuccesses = (a: MatchAiAnalyses | undefined) => (a ? AI_PROVIDER_ORDER.filter((p) => a.providers[p].success).length : 0);

/** Écart maximal (en points) entre une estimation IA et une référence, sur le 1X2. */
export function maxDeviation(p: OneXTwo, ref: OneXTwo): number {
  return Math.max(Math.abs(p.home - ref.home), Math.abs(p.draw - ref.draw), Math.abs(p.away - ref.away)) * 100;
}

/** Erreur renvoyée par l'Edge Function, avec son motif (quota, offre, rencontre commencée…). */
export class AiRequestError extends Error {
  constructor(
    message: string,
    public reason: string | null,
  ) {
    super(message);
    this.name = "AiRequestError";
  }
}
