/**
 * Historique des prédictions (Phase 9) : prédictions enregistrées avant le coup
 * d'envoi, jamais modifiées, puis réglées sur le résultat officiel.
 */
import type { SettlementStatus } from "@/lib/stats/settlement";

export type PredictionKind = "engine" | "consensus";
export type HistoryState = "finished" | "upcoming" | "void";
export type PredictionStatus = "pending" | SettlementStatus;

export interface HistoryPrediction {
  market: string;
  selection: string;
  probability: number;
  status: PredictionStatus;
  oddsObserved: number | null;
  bookmaker: string | null;
  marketProbability: number | null;
  closingOdds: number | null;
  closingMarketProbability: number | null;
  note: string | null;
}

export interface HistoryMatch {
  id: string;
  kickoffAt: string;
  status: string;
  competition: { id: string; name: string };
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  decidedIn: "regular" | "extra_time" | "penalties" | null;
  regularHome: number | null;
  regularAway: number | null;
}

export interface HistoryEntry {
  match: HistoryMatch;
  kind: PredictionKind;
  /** Enregistrement du dernier jeu de prédictions avant le coup d'envoi. */
  recordedAt: string;
  /** Nombre de jeux enregistrés avant le coup d'envoi (le dernier fait foi). */
  versions: number;
  dataQuality: number | null;
  engineVersion: string | null;
  predictions: HistoryPrediction[];
}

export interface HistoryFilters {
  /** Fenêtre en jours (null : tout l'historique). */
  days: number | null;
  competitionId: string | null;
  kind: PredictionKind;
  state: HistoryState;
  page: number;
}

export interface HistoryPage {
  entries: HistoryEntry[];
  total: number;
  page: number;
  pageSize: number;
  competitions: { id: string; name: string }[];
  /** Démonstration : historique fictif calculé dans le navigateur. */
  demo: boolean;
}

export const HISTORY_PAGE_SIZE = 20;

export const STATUS_LABELS: Record<PredictionStatus, string> = {
  pending: "En attente",
  won: "Gagnée",
  lost: "Perdue",
  void: "Sans objet",
  unsettled: "Non réglée",
};
