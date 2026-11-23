import {
  type ConsensusResult,
  type ConsensusSettings,
  CONSENSUS_SOURCES,
  DEFAULT_CONSENSUS_SETTINGS,
  type SourcePerformance,
} from "@/types/consensus";
import type { MatchInsight, ModelSource, OneXTwo, UserRole } from "@/types/domain";

/** Offres qui incluent le consensus (comme la RLS de consensus_outputs). */
export const CONSENSUS_ROLES: UserRole[] = ["premium", "expert", "admin"];
export const hasConsensusAccess = (role: UserRole | undefined) => Boolean(role && CONSENSUS_ROLES.includes(role));

const isProb = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const isTriple = (v: unknown): v is OneXTwo => {
  const o = v as Record<string, unknown> | null;
  return Boolean(o) && isProb(o!.home) && isProb(o!.draw) && isProb(o!.away);
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Ligne de latest_consensus telle que lue par l'interface. */
export interface ConsensusRow {
  match_id: string;
  status: string;
  payload: unknown;
  created_at: string;
}

/**
 * Relit un résultat enregistré par private.consensus_compute. Une forme
 * inattendue est écartée (null) plutôt qu'affichée.
 */
export function parseConsensus(row: ConsensusRow): ConsensusResult | null {
  const p = row.payload as Record<string, unknown> | null;
  if (!p || (p.status !== "published" && p.status !== "insufficient")) return null;
  const sources = (Array.isArray(p.sources) ? p.sources : []).filter((s): s is ModelSource => CONSENSUS_SOURCES.includes(s as ModelSource));
  if (p.status === "insufficient") {
    return {
      status: "insufficient",
      reason: typeof p.reason === "string" ? p.reason : "Consensus indisponible.",
      version: String(p.version ?? ""),
      sources,
      weights: [],
      probabilities: null,
      median: null,
      spread: null,
      sd: null,
      over25: null,
      bttsYes: null,
      disagreementIndex: null,
      disagreementLevel: null,
      confidence: null,
      favorite: null,
      divergences: [],
      market: null,
      inputs: Array.isArray(p.inputs) ? (p.inputs as ConsensusResult["inputs"]) : [],
      createdAt: row.created_at,
    };
  }
  if (!isTriple(p.probabilities) || !Array.isArray(p.weights)) return null;
  const level = p.disagreementLevel;
  const conf = p.confidence;
  return {
    status: "published",
    reason: null,
    version: String(p.version ?? ""),
    sources,
    weights: (p.weights as ConsensusResult["weights"]).filter((w) => CONSENSUS_SOURCES.includes(w.source) && Number.isFinite(w.weight)),
    probabilities: p.probabilities,
    median: isTriple(p.median) ? p.median : null,
    spread: isTriple(p.spread) ? p.spread : null,
    sd: isTriple(p.sd) ? p.sd : null,
    over25: isProb(p.over25) ? p.over25 : null,
    bttsYes: isProb(p.bttsYes) ? p.bttsYes : null,
    disagreementIndex: num(p.disagreementIndex),
    disagreementLevel: level === "faible" || level === "modéré" || level === "élevé" ? level : null,
    confidence: conf === "faible" || conf === "modérée" || conf === "élevée" ? conf : null,
    favorite: p.favorite === "home" || p.favorite === "draw" || p.favorite === "away" ? p.favorite : null,
    divergences: Array.isArray(p.divergences) ? (p.divergences as ConsensusResult["divergences"]) : [],
    market: p.market && isTriple((p.market as Record<string, unknown>).probabilities) ? (p.market as ConsensusResult["market"]) : null,
    inputs: Array.isArray(p.inputs) ? (p.inputs as ConsensusResult["inputs"]) : [],
    createdAt: row.created_at,
    engineUncertainty:
      p.engineUncertainty === "faible" || p.engineUncertainty === "modérée" || p.engineUncertainty === "élevée" ? p.engineUncertainty : null,
  };
}

/** Résumé utilisé par le tableau de bord et la fiche match. */
export function consensusSummary(r: ConsensusResult | null | undefined): MatchInsight["consensus"] {
  if (!r || r.status !== "published" || !r.probabilities || !r.favorite) return null;
  const sel = r.favorite;
  return {
    selection: sel,
    probability: r.probabilities[sel],
    median: r.median?.[sel] ?? r.probabilities[sel],
    spread: r.spread?.[sel] ?? 0,
    disagreementIndex: r.disagreementIndex ?? 0,
    disagreementLevel: r.disagreementLevel ?? "faible",
  };
}

export interface PerformanceRow {
  source: string;
  window_days: number;
  n_settled: number;
  log_loss: number | null;
  brier: number | null;
  n_paired: number;
  delta_log_loss: number | null;
  computed_at: string | null;
}

export function parsePerformance(rows: readonly PerformanceRow[]): SourcePerformance[] {
  const known = [...CONSENSUS_SOURCES, "consensus"] as const;
  return known.map((source) => {
    const r = rows.find((x) => x.source === source);
    return {
      source,
      windowDays: r?.window_days ?? DEFAULT_CONSENSUS_SETTINGS.windowDays,
      nSettled: r?.n_settled ?? 0,
      logLoss: r ? num(r.log_loss) : null,
      brier: r ? num(r.brier) : null,
      nPaired: r?.n_paired ?? 0,
      deltaLogLoss: r ? num(r.delta_log_loss) : null,
      computedAt: r?.computed_at ?? null,
    };
  });
}

export function parseConsensusSettings(value: unknown): ConsensusSettings {
  const v = (value ?? {}) as Record<string, unknown>;
  const pick = (k: keyof ConsensusSettings) => num(v[k]) ?? DEFAULT_CONSENSUS_SETTINGS[k];
  return {
    tau: pick("tau"),
    floorWeight: pick("floorWeight"),
    priorStrength: pick("priorStrength"),
    minPairedMatches: pick("minPairedMatches"),
    divergencePoints: pick("divergencePoints"),
    windowDays: pick("windowDays"),
  };
}

export interface ConsensusMethod {
  performance: SourcePerformance[];
  settings: ConsensusSettings;
  fictional: boolean;
}
