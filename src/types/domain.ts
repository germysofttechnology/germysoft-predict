import type { EngineAnalysis } from "./engine";
import type { ConsensusResult } from "./consensus";

/**
 * Modèle de domaine GermySoft-Predict.
 * Architecture multi-sports : chaque sport possède ses marchés et ses modèles.
 */

export type SportId = "football" | "basketball" | "tennis" | "volleyball" | "baseball" | "hockey";

export type UserRole = "visitor" | "free" | "starter" | "premium" | "expert" | "admin";

export interface Competition {
  id: string;
  name: string;
  country: string;
  sport: SportId;
  /** Couleur d'identification dans les graphiques */
  color: string;
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
}

export type MatchStatus = "scheduled" | "live" | "finished" | "postponed";

/** Qualité des données d'un match : score 0–100 et champs manquants. */
export interface DataQuality {
  score: number;
  available: DataField[];
  missing: DataField[];
  lastSyncAt: string;
}

export type DataField =
  "classement" | "forme" | "confrontations" | "domicile_exterieur" | "blessures" | "compositions" | "cotes" | "statistiques_avancees";

export const DATA_FIELD_LABELS: Record<DataField, string> = {
  classement: "Classements",
  forme: "Forme récente",
  confrontations: "Confrontations directes",
  domicile_exterieur: "Stats domicile/extérieur",
  blessures: "Blessures et suspensions",
  compositions: "Compositions",
  cotes: "Cotes bookmakers",
  statistiques_avancees: "Stats avancées (tirs, corners…)",
};

export type ModelSource = "openai" | "anthropic" | "deepseek" | "germysoft-stats";

export const MODEL_LABELS: Record<ModelSource, string> = {
  openai: "GPT",
  anthropic: "Claude",
  deepseek: "DeepSeek",
  "germysoft-stats": "Modèle statistique",
};

export interface OneXTwo {
  home: number;
  draw: number;
  away: number;
}

export interface OddsSnapshot {
  bookmaker: string;
  home: number;
  draw: number;
  away: number;
  observedAt: string;
}

export interface ModelEstimate1X2 {
  source: ModelSource;
  probabilities: OneXTwo;
  modelVersion: string;
  createdAt: string;
}

export type Selection1X2 = keyof OneXTwo;

export const SELECTION_LABELS: Record<Selection1X2, string> = {
  home: "Victoire domicile",
  draw: "Match nul",
  away: "Victoire extérieur",
};

export interface ValueOpportunity {
  selection: Selection1X2;
  odds: number;
  marketProbability: number;
  modelProbability: number;
  expectedValue: number;
}

export interface MatchInsight {
  match: Match;
  competition: Competition;
  /** Estimation du moteur statistique (null si données insuffisantes) */
  stats: {
    probabilities: OneXTwo;
    over25: number;
    bttsYes: number;
    expectedGoals: { home: number; away: number };
    topScore: { home: number; away: number; p: number };
  } | null;
  /** Estimations des agents IA disponibles (vide si non configurés) */
  aiEstimates: ModelEstimate1X2[];
  consensus: {
    selection: Selection1X2;
    probability: number;
    median: number;
    spread: number;
    disagreementIndex: number;
    disagreementLevel: "faible" | "modéré" | "élevé";
  } | null;
  odds: OddsSnapshot | null;
  /** Cotes 1X2 de chaque bookmaker (comparateur). Vide si aucune cote complète. */
  bookOdds: OddsSnapshot[];
  openingOdds: OddsSnapshot | null;
  marketProbabilities: OneXTwo | null;
  bookmakerMargin: number | null;
  bestValue: ValueOpportunity | null;
  /** Raison de l'absence de probabilités, affichée à la place de la barre 1X2 */
  statsNote?: string;
  /** Dernière sortie complète du moteur statistique (marchés, simulations, incertitude) */
  engine?: EngineAnalysis | null;
  /** Dernier consensus complet (poids, dispersion, divergences) — offres Premium et plus */
  consensusDetail?: ConsensusResult | null;
}

export interface Match {
  id: string;
  /** Score (matchs en cours ou terminés), tel que fourni par la source */
  score?: { home: number | null; away: number | null } | null;
  sport: SportId;
  competitionId: string;
  kickoff: string;
  home: Team;
  away: Team;
  status: MatchStatus;
  dataQuality: DataQuality;
  /** Match en cours : minute et phase transmises par le fournisseur */
  live?: { minute: number | null; phase: string | null; updatedAt: string | null } | null;
}

export type ProviderState = "connected" | "unavailable" | "error" | "missing_config" | "disabled" | "demo";

export interface ProviderStatus {
  id: ModelSource;
  name: string;
  role: string;
  state: ProviderState;
  model: string | null;
  /** Date du dernier test réel de connexion — obligatoire pour l'état « connected » */
  lastCheckedAt: string | null;
  /** Activé par un administrateur (fournisseurs réels uniquement) */
  enabled?: boolean;
  message: string;
}

export interface OddsAlert {
  id: string;
  matchId: string;
  label: string;
  selection: Selection1X2;
  from: number;
  to: number;
  changePct: number;
  observedAt: string;
}

export type AnalysisStatus = "done" | "running" | "queued" | "failed";

export interface AnalysisRun {
  id: string;
  matchId: string;
  label: string;
  competition: string;
  status: AnalysisStatus;
  models: ModelSource[];
  createdAt: string;
  durationSec: number | null;
}

export interface PerformancePoint {
  period: string;
  /** Score de Brier moyen du modèle (plus bas = meilleur) */
  brierModel: number;
  /** Score de Brier des probabilités de marché sans marge (référence ; absent sans cote de clôture) */
  brierMarket: number | null;
  accuracy: number;
  sampleSize: number;
}

export interface DataCoverage {
  field: DataField;
  coverage: number;
}

export interface DashboardData {
  generatedAt: string;
  summary: {
    matchesToday: number;
    matchesAnalyzed: number;
    predictionsAvailable: number;
    valueBets: number;
    analysesRunning: number;
  };
  insights: MatchInsight[];
  byCompetition: { competition: Competition; predictions: number; matches: number }[];
  performance: PerformancePoint[];
  oddsAlerts: OddsAlert[];
  recentAnalyses: AnalysisRun[];
  dataQuality: {
    averageScore: number;
    coverage: DataCoverage[];
    lastSyncAt: string | null;
  };
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  kind: "odds" | "analysis" | "system" | "match";
  read: boolean;
  /** Lien interne vers la page concernée */
  link?: string | null;
}
