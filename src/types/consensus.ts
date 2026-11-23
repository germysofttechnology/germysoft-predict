import type { ModelSource, OneXTwo, Selection1X2 } from "./domain";

/** Ordre d'affichage et de calcul des sources du consensus. */
export const CONSENSUS_SOURCES: ModelSource[] = ["germysoft-stats", "openai", "anthropic", "deepseek"];

export const CONSENSUS_VERSION = "gs-consensus-6.0.0";

export type DisagreementLevel = "faible" | "modéré" | "élevé";
export type ConsensusConfidence = "faible" | "modérée" | "élevée";
export type UncertaintyLevel = "faible" | "modérée" | "élevée";

/** Estimation d'une source au moment du calcul. */
export interface ConsensusInput {
  source: ModelSource;
  probabilities: OneXTwo;
  over25: number | null;
  bttsYes: number | null;
  /** Horodatage de l'estimation (ISO) */
  at: string | null;
  model?: string | null;
  /** Facteurs avancés par la source (IA) pour expliquer un écart */
  factors: string[];
}

/** Performance mesurée d'une source, appariée au moteur sur les mêmes rencontres réglées. */
export interface SourceBasis {
  source: ModelSource;
  nPaired: number;
  /** Log loss moyenne de la source moins celle du moteur (négatif = meilleure) */
  deltaLogLoss: number | null;
}

export interface ConsensusSettings {
  /** Température des poids : un écart de log loss de τ divise le poids par e */
  tau: number;
  /** Poids minimal avant normalisation */
  floorWeight: number;
  /** Force de l'a priori « poids égaux » (en nombre de rencontres) */
  priorStrength: number;
  /** Rencontres appariées nécessaires avant d'utiliser la performance */
  minPairedMatches: number;
  /** Écart (points) au-delà duquel une source est signalée comme divergente */
  divergencePoints: number;
  /** Fenêtre de mesure de la performance (jours) */
  windowDays: number;
}

export const DEFAULT_CONSENSUS_SETTINGS: ConsensusSettings = {
  tau: 0.05,
  floorWeight: 0.05,
  priorStrength: 50,
  minPairedMatches: 30,
  divergencePoints: 8,
  windowDays: 180,
};

export interface ConsensusWeight {
  source: ModelSource;
  weight: number;
  basis: "référence" | "égal" | "performance";
  nPaired: number;
  /** Écart de log loss après rétrécissement vers 0 */
  shrunkDelta: number;
}

export interface ConsensusDivergence {
  source: ModelSource;
  selection: Selection1X2;
  sourceProbability: number;
  consensusProbability: number;
  /** Écart en points (source − consensus) */
  diffPoints: number;
  factors: string[];
}

export interface ConsensusResult {
  status: "published" | "insufficient";
  reason: string | null;
  version: string;
  sources: ModelSource[];
  weights: ConsensusWeight[];
  probabilities: OneXTwo | null;
  median: OneXTwo | null;
  spread: OneXTwo | null;
  sd: OneXTwo | null;
  over25: number | null;
  bttsYes: number | null;
  disagreementIndex: number | null;
  disagreementLevel: DisagreementLevel | null;
  confidence: ConsensusConfidence | null;
  favorite: Selection1X2 | null;
  divergences: ConsensusDivergence[];
  market: { probabilities: OneXTwo; diffPoints: OneXTwo } | null;
  inputs: ConsensusInput[];
  createdAt?: string;
  engineUncertainty?: UncertaintyLevel | null;
}

/** Performance d'une source (table source_performance). */
export interface SourcePerformance {
  source: ModelSource | "consensus";
  windowDays: number;
  nSettled: number;
  logLoss: number | null;
  brier: number | null;
  nPaired: number;
  deltaLogLoss: number | null;
  computedAt: string | null;
}
