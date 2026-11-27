import type { MatchInsight, MatchStatus } from "./domain";

export interface LiveMatch {
  /** Données d'avant-match (moteur, cotes, qualité) */
  insight: MatchInsight;
  status: MatchStatus;
  score: { home: number; away: number } | null;
  minute: number | null;
  phase: string | null;
  /** Dernière mise à jour du score ou de la minute */
  updatedAt: string | null;
}

export interface LiveBoard {
  matches: LiveMatch[];
  generatedAt: string;
  /** Intervalle de synchronisation en direct (minutes), null si inconnu */
  cadenceMinutes: number | null;
  liveEnabled: boolean;
  fictional: boolean;
}

export const LIVE_PHASE_LABELS: Record<string, string> = {
  "1H": "1re mi-temps",
  HT: "Mi-temps",
  "2H": "2e mi-temps",
  ET: "Prolongation",
  BT: "Pause avant prolongation",
  P: "Tirs au but",
  SUSP: "Suspendu",
  INT: "Interrompu",
  LIVE: "En cours",
};
