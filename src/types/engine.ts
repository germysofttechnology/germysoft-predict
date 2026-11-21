/**
 * Vue frontend d'une sortie du moteur statistique (table engine_outputs).
 * Les types de base sont ceux du moteur lui-même : une seule définition.
 */
import type {
  EngineParameters,
  FixtureStatus,
  MarketProbability,
  ModelPrediction,
  ScoreProbability,
  SimulationSummary,
  TeamSnapshot,
  UncertaintyAssessment,
  UncertaintyLevel,
} from "@engine/types.ts";
import type { OneXTwo } from "./domain";

export type { FixtureStatus, MarketProbability, ModelPrediction, ScoreProbability, SimulationSummary, UncertaintyAssessment, UncertaintyLevel };

export interface ValueQuote {
  market: string;
  selection: string;
  label: string;
  odds: number;
  bookmaker: string;
  marketProbability: number | null;
  modelProbability: number;
  expectedValue: number;
}

export interface EngineContext {
  historyMatches: number;
  historyFrom: string | null;
  historyTo: string | null;
  validation: {
    passed: boolean;
    method: string;
    scoredMatches: number;
    from: string | null;
    to: string | null;
    logLoss: number | null;
    brier: number | null;
    baselineLogLoss: number | null;
    baselineBrier: number | null;
    temperature: number;
  };
  parameters: EngineParameters | null;
  settings: { simulations: number; halfLifeDays: number; minTeamMatches: number };
}

export interface EngineAnalysis {
  matchId: string;
  status: FixtureStatus;
  engineVersion: string;
  generatedAt: string;
  /** Calculé dans le navigateur sur des données fictives (mode démonstration). */
  demo: boolean;
  reasons: string[];
  probabilities: OneXTwo | null;
  expectedGoals: { home: number; away: number } | null;
  models: ModelPrediction[];
  markets: MarketProbability[];
  topScores: ScoreProbability[];
  scoreMatrix: { goals: number; cells: number[][]; other: number } | null;
  simulation: SimulationSummary | null;
  uncertainty: UncertaintyAssessment | null;
  teams: { home: TeamSnapshot; away: TeamSnapshot } | null;
  value: ValueQuote[];
  context: EngineContext | null;
}

export const FIXTURE_STATUS_LABELS: Record<FixtureStatus, string> = {
  published: "Publiée",
  insufficient_data: "Données insuffisantes",
  not_validated: "Moteur non validé",
};
