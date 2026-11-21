/**
 * Types et paramètres du moteur statistique GermySoft.
 */
import type { P3 } from "./math.ts";

export const ENGINE_VERSION = "gs-engine-4.0.0";

/** Match terminé servant à l'apprentissage. Le coup d'envoi est en millisecondes UTC. */
export interface HistoricalMatch {
  id: string;
  kickoff: number;
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
}

/** Rencontre à venir à analyser. */
export interface Fixture {
  id: string;
  kickoff: number;
  home: string;
  away: string;
  /** Noms affichés (les identifiants peuvent être des UUID). */
  homeName?: string;
  awayName?: string;
  /** Score de qualité des données (0–100) calculé à la synchronisation, s'il existe. */
  dataQuality?: number | null;
}

export const SIMULATION_SIZES = [10_000, 50_000, 100_000] as const;
export type SimulationSize = (typeof SIMULATION_SIZES)[number];

export interface EngineSettings {
  /** Nombre de tirages Monte-Carlo par rencontre. */
  simulations: SimulationSize;
  /** Demi-vie de la pondération temporelle des matchs (jours). */
  halfLifeDays: number;
  /** Nombre minimal de matchs dans l'historique pour chaque équipe avant publication. */
  minTeamMatches: number;
  /** Force de l'a priori bayésien, en « matchs équivalents » ramenant chaque équipe vers la moyenne. */
  priorMatches: number;
  /** Part la plus récente de l'historique réservée à la validation hors échantillon. */
  validationShare: number;
  /** Taille minimale de la fenêtre de validation. */
  minValidationMatches: number;
  /** Taille minimale de l'historique d'entraînement. */
  minTrainingMatches: number;
  /** Échantillons nécessaires pour entraîner le gradient boosting. */
  minBoostingSamples: number;
  /** Modèles désactivés par un administrateur (identifiants du registre). */
  disabledModels: string[];
  /** Graine des simulations (reproductibilité). */
  seed: number;
}

export const DEFAULT_SETTINGS: EngineSettings = {
  simulations: 10_000,
  halfLifeDays: 180,
  minTeamMatches: 6,
  priorMatches: 4,
  validationShare: 0.2,
  minValidationMatches: 60,
  minTrainingMatches: 150,
  minBoostingSamples: 400,
  disabledModels: [],
  seed: 20261121,
};

const num = (v: unknown, fallback: number, lo: number, hi: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** Paramètres validés et bornés : une valeur absurde ne peut pas dégrader silencieusement le moteur. */
export function resolveSettings(input: Partial<Record<keyof EngineSettings, unknown>> | null | undefined): EngineSettings {
  const s = input ?? {};
  const sims = Number(s.simulations);
  return {
    simulations: (SIMULATION_SIZES as readonly number[]).includes(sims) ? (sims as SimulationSize) : DEFAULT_SETTINGS.simulations,
    halfLifeDays: num(s.halfLifeDays, DEFAULT_SETTINGS.halfLifeDays, 30, 1000),
    minTeamMatches: Math.round(num(s.minTeamMatches, DEFAULT_SETTINGS.minTeamMatches, 3, 30)),
    priorMatches: num(s.priorMatches, DEFAULT_SETTINGS.priorMatches, 0.5, 20),
    validationShare: num(s.validationShare, DEFAULT_SETTINGS.validationShare, 0.1, 0.4),
    minValidationMatches: Math.round(num(s.minValidationMatches, DEFAULT_SETTINGS.minValidationMatches, 30, 1000)),
    minTrainingMatches: Math.round(num(s.minTrainingMatches, DEFAULT_SETTINGS.minTrainingMatches, 60, 5000)),
    minBoostingSamples: Math.round(num(s.minBoostingSamples, DEFAULT_SETTINGS.minBoostingSamples, 150, 10000)),
    disabledModels: Array.isArray(s.disabledModels) ? s.disabledModels.filter((x): x is string => typeof x === "string") : [],
    seed: Math.round(num(s.seed, DEFAULT_SETTINGS.seed, 0, 2 ** 31 - 1)),
  };
}

export type UncertaintyLevel = "faible" | "modérée" | "élevée";

export interface MarketProbability {
  market: string;
  selection: string;
  label: string;
  probability: number;
  /** Cote « juste » = 1 / p (sans marge). */
  fairOdds: number | null;
}

export interface ScoreProbability {
  home: number;
  away: number;
  p: number;
}

export interface ModelPrediction {
  id: string;
  label: string;
  probabilities: P3 | null;
  /** Poids dans l'ensemble (0 si exclu). */
  weight: number;
  note?: string;
}

export interface SimulationSummary {
  iterations: number;
  seed: number;
  /** Fréquences observées sur les tirages — ce ne sont pas des certitudes. */
  outcomes: { home: number; draw: number; away: number };
  /** Erreur standard Monte-Carlo de chaque fréquence. */
  standardError: { home: number; draw: number; away: number };
  over: Record<string, number>;
  btts: number;
  /** Distribution du total de buts : index 0..6, dernier élément = 7 buts ou plus. */
  totalGoals: number[];
  topScores: ScoreProbability[];
  /** Intervalles à 90 % des probabilités, issus de l'incertitude sur les forces des équipes. */
  credible: { home: [number, number]; draw: [number, number]; away: [number, number]; over25: [number, number]; btts: [number, number] };
  expectedGoals: { home: [number, number]; away: [number, number] };
  parameterDraws: number;
}

export interface UncertaintyAssessment {
  level: UncertaintyLevel;
  modelSpread: number;
  credibleWidth: number;
  homeMatches: number;
  awayMatches: number;
  dataQuality: number | null;
  reasons: string[];
}

export interface TeamSnapshot {
  matches: number;
  elo: number;
  attack: number;
  defence: number;
}

export type FixtureStatus = "published" | "insufficient_data" | "not_validated";

export interface FixturePrediction {
  fixtureId: string;
  status: FixtureStatus;
  reasons: string[];
  expectedGoals: { home: number; away: number } | null;
  models: ModelPrediction[];
  /** Probabilités publiées : ensemble pondéré puis calibré. */
  probabilities: { home: number; draw: number; away: number } | null;
  markets: MarketProbability[];
  topScores: ScoreProbability[];
  /** Matrice P(score) de 0 à 6 buts par équipe ; « other » = masse au-delà. */
  scoreMatrix: { goals: number; cells: number[][]; other: number } | null;
  simulation: SimulationSummary | null;
  uncertainty: UncertaintyAssessment | null;
  teams: { home: TeamSnapshot; away: TeamSnapshot };
}

export interface ModelValidation {
  id: string;
  label: string;
  logLoss: number;
  brier: number;
  n: number;
  /** Meilleur que la référence (fréquences de base) : admis dans l'ensemble. */
  eligible: boolean;
  weight: number;
}

export interface ValidationReport {
  available: boolean;
  reason?: string;
  passed: boolean;
  method: string;
  trainingMatches: number;
  validationMatches: number;
  scoredMatches: number;
  blocks: number;
  from: string | null;
  to: string | null;
  baseline: { logLoss: number; brier: number } | null;
  models: ModelValidation[];
  /** Score de l'ensemble en validation croisée (poids appris sur une moitié, évalués sur l'autre). */
  ensemble: { logLoss: number; brier: number } | null;
  temperature: number;
  /** Poids des fréquences de base dans le mélange (rétrécissement vers la référence). */
  baselineWeight: number;
  /** Fiabilité de l'ensemble : probabilité moyenne annoncée et fréquence observée par tranche. */
  reliability: { bin: string; predicted: number; observed: number; n: number }[];
}

export interface DataQualityReport {
  received: number;
  kept: number;
  rejected: Record<string, number>;
  teams: number;
  from: string | null;
  to: string | null;
}

export interface EngineParameters {
  homeAdvantage: number;
  baseGoals: { home: number; away: number };
  rho: number;
  elo: { k: number; homeAdvantage: number };
  logistic: { beta: number[]; thresholds: [number, number] } | null;
  boosting: { rounds: number; features: string[] } | null;
}

export interface EngineResult {
  engineVersion: string;
  generatedAt: string;
  settings: EngineSettings;
  quality: DataQualityReport;
  validation: ValidationReport;
  parameters: EngineParameters | null;
  fixtures: FixturePrediction[];
  timings: Record<string, number>;
}
