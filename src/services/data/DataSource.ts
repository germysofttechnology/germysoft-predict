import type { AiRequestResult, MatchAiAnalyses } from "@/types/ai";
import type { GenerateOptions, LegSpec, MatchModel, SimulationRequest } from "@combos/index.ts";
import type { ConsensusMethod } from "./consensusView";
import type { ComboOddsRow, GenerateResponse, SavedCombination, SavedSnapshot, SimulateResponse } from "./combosView";
import type { AppNotification, DashboardData, MatchInsight, ProviderStatus } from "@/types/domain";
import type { LiveBoard } from "@/types/live";
import type { ValueBoard } from "@/types/value";

/**
 * Contrat unique d'accès aux données pour l'interface.
 * Deux implémentations interchangeables :
 *  - DemoDataSource : données fictives clairement signalées ;
 *  - LiveDataSource : Supabase (tables + Edge Functions), alimenté par les
 *    fournisseurs réels (API-Football, Sportmonks, The Odds API, football-data.org)
 *    et par le GermySoft AI Orchestrator.
 */
export interface DataSource {
  readonly kind: "demo" | "live";
  getDashboard(day: Date): Promise<DashboardData | SetupRequired>;
  getMatchesOfDay(day: Date): Promise<MatchInsight[] | SetupRequired>;
  getProviderStatuses(): Promise<ProviderStatus[]>;
  getNotifications(): Promise<AppNotification[]>;
  /** Analyses des IA (dernière réussite et dernier échec par fournisseur) pour des rencontres. */
  getAiAnalyses(insights: readonly MatchInsight[]): Promise<Record<string, MatchAiAnalyses>>;
  /** Demande une analyse IA (Edge Function ai-orchestrator, soumise au quota de l'offre). */
  requestAiAnalysis(matchId: string, options?: { force?: boolean }): Promise<AiRequestResult>;
  /** Méthode du consensus : performance mesurée des sources et réglages. */
  getConsensusMethod(): Promise<ConsensusMethod>;
  /** Cotes des marchés combinables (1X2, double chance, plus/moins, les deux marquent…) pour des rencontres. */
  getComboOdds(insights: readonly MatchInsight[]): Promise<Record<string, ComboOddsRow[]>>;
  /** Générateur de combinaisons (Edge Function combinator, quota de l'offre ; calcul local en démo). */
  generateCombinations(request: GenerateOptions, models: ReadonlyMap<string, MatchModel>): Promise<GenerateResponse>;
  /** Simulation Monte-Carlo d'une combinaison (Edge Function combinator ; calcul local en démo). */
  simulateCombination(request: SimulationRequest, models: ReadonlyMap<string, MatchModel>): Promise<SimulateResponse>;
  getSavedCombinations(): Promise<SavedCombination[]>;
  saveCombination(name: string, legs: LegSpec[], snapshot: SavedSnapshot): Promise<string>;
  deleteSavedCombination(id: string): Promise<void>;
  /** Value bets actifs des rencontres à venir (offres Premium et plus ; liste vide sinon). */
  getValueBets(): Promise<ValueBoard | SetupRequired>;
  /** Rencontres en cours, sur le point de commencer ou tout juste terminées. */
  getLiveBoard(): Promise<LiveBoard | SetupRequired>;
}

/** Retourné quand une fonctionnalité dépend d'une configuration absente. */
export interface SetupRequired {
  setupRequired: true;
  reason: string;
  steps: string[];
}

export const isSetupRequired = (v: unknown): v is SetupRequired => typeof v === "object" && v !== null && (v as SetupRequired).setupRequired === true;
