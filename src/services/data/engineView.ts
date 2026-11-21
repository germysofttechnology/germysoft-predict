/**
 * Lecture des sorties du moteur statistique et conversion vers le modèle
 * d'affichage (MatchInsight). Utilisé à l'identique en production
 * (table engine_outputs) et en démonstration (moteur exécuté localement).
 */
import type { EngineAnalysis, ValueQuote } from "@/types/engine";
import type { MatchInsight, Selection1X2, ValueOpportunity } from "@/types/domain";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface EngineOutputRow {
  match_id: string;
  status: EngineAnalysis["status"];
  engine_version: string;
  created_at: string;
  payload: Any;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

export function parseEngineOutput(row: EngineOutputRow, demo = false): EngineAnalysis {
  const p = (row.payload ?? {}) as Any;
  const probs = p.probabilities;
  return {
    matchId: row.match_id,
    status: row.status,
    engineVersion: row.engine_version,
    generatedAt: row.created_at,
    demo,
    reasons: arr<string>(p.reasons),
    probabilities:
      row.status === "published" && probs && [probs.home, probs.draw, probs.away].every((x: unknown) => typeof x === "number")
        ? { home: probs.home, draw: probs.draw, away: probs.away }
        : null,
    expectedGoals: p.expectedGoals ?? null,
    models: arr(p.models),
    markets: arr(p.markets),
    topScores: arr(p.topScores),
    scoreMatrix: p.scoreMatrix ?? null,
    simulation: p.simulation ?? null,
    uncertainty: p.uncertainty ?? null,
    teams: p.teams ?? null,
    value: arr<ValueQuote>(p.value),
    context: p.context ?? null,
  };
}

export function marketProbability(a: EngineAnalysis, market: string, selection: string): number | null {
  return a.markets.find((m) => m.market === market && m.selection === selection)?.probability ?? null;
}

/** Bloc « stats » du tableau de bord : uniquement pour une sortie publiée. */
export function statsFromEngine(a: EngineAnalysis | null | undefined): MatchInsight["stats"] {
  if (!a || a.status !== "published" || !a.probabilities || !a.expectedGoals) return null;
  const top = a.topScores[0] ?? { home: 0, away: 0, p: 0 };
  return {
    probabilities: a.probabilities,
    over25: marketProbability(a, "OU_2.5", "over") ?? 0,
    bttsYes: marketProbability(a, "BTTS", "yes") ?? 0,
    expectedGoals: a.expectedGoals,
    topScore: top,
  };
}

/** Motif affiché à la place des probabilités quand la rencontre n'est pas publiée. */
export function engineNote(a: EngineAnalysis | null | undefined, fallback: string): string {
  if (!a) return fallback;
  if (a.status === "published") return "";
  return a.reasons[0] ?? fallback;
}

/**
 * Meilleure espérance positive sur le 1X2, au seuil de 3 %. Une espérance
 * positive n'est pas un gain garanti : elle dépend de la justesse du modèle.
 */
export function bestValueFromEngine(a: EngineAnalysis | null | undefined, threshold = 0.03): ValueOpportunity | null {
  if (!a || a.status !== "published") return null;
  const candidates = a.value.filter((v) => v.market === "FT_1X2" && v.expectedValue >= threshold);
  if (!candidates.length) return null;
  const best = candidates.reduce((x, y) => (y.expectedValue > x.expectedValue ? y : x));
  return {
    selection: best.selection as Selection1X2,
    odds: best.odds,
    marketProbability: best.marketProbability ?? 1 / best.odds,
    modelProbability: best.modelProbability,
    expectedValue: best.expectedValue,
  };
}

/** Complète un MatchInsight avec la sortie du moteur. */
export function withEngine(insight: MatchInsight, a: EngineAnalysis | null | undefined, fallbackNote: string): MatchInsight {
  const stats = statsFromEngine(a);
  return {
    ...insight,
    engine: a ?? null,
    stats,
    statsNote: stats ? undefined : engineNote(a, fallbackNote),
    bestValue: bestValueFromEngine(a) ?? insight.bestValue,
  };
}
