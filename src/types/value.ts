import type { AlertSettings, ValueFlag } from "@/lib/stats/valueBets";

export interface ValueBet {
  id: string;
  matchId: string;
  kickoff: string;
  home: string;
  away: string;
  competition: string;
  market: string;
  selection: string;
  label: string;
  bookmaker: string;
  odds: number;
  modelProbability: number;
  marketProbability: number | null;
  expectedValue: number;
  /** Probabilité du modèle − probabilité du marché sans marge */
  edge: number | null;
  flags: ValueFlag[];
  dataQuality: number | null;
  uncertainty: string | null;
  firstDetectedAt: string;
  firstOdds: number;
  firstExpectedValue: number;
  lastSeenAt: string;
}

export interface ValueBoard {
  bets: ValueBet[];
  settings: AlertSettings;
  generatedAt: string;
  fictional: boolean;
}
