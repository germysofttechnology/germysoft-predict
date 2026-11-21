import type { AppNotification, DashboardData, MatchInsight, ProviderStatus } from "@/types/domain";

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
}

/** Retourné quand une fonctionnalité dépend d'une configuration absente. */
export interface SetupRequired {
  setupRequired: true;
  reason: string;
  steps: string[];
}

export const isSetupRequired = (v: unknown): v is SetupRequired => typeof v === "object" && v !== null && (v as SetupRequired).setupRequired === true;
