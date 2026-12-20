import type { AlertDirection } from "@/lib/odds/alerts";

export type AlertSelection = "home" | "draw" | "away";

/** Alerte de cote personnalisée d'un utilisateur. */
export interface UserOddsAlert {
  id: string;
  matchId: string;
  homeName: string;
  awayName: string;
  kickoffAt: string;
  selection: AlertSelection;
  direction: AlertDirection;
  threshold: number;
  active: boolean;
  triggeredAt: string | null;
  triggeredOdds: number | null;
  createdAt: string;
}

/** Ligne renvoyée par public.get_odds_alerts(). */
export interface OddsAlertRow {
  id: string;
  match_id: string;
  selection: AlertSelection;
  direction: AlertDirection;
  threshold: number;
  active: boolean;
  triggered_at: string | null;
  triggered_odds: number | null;
  created_at: string;
  kickoff_at: string;
  home_name: string;
  away_name: string;
}

export function alertFromRow(r: OddsAlertRow): UserOddsAlert {
  return {
    id: r.id,
    matchId: r.match_id,
    homeName: r.home_name,
    awayName: r.away_name,
    kickoffAt: r.kickoff_at,
    selection: r.selection,
    direction: r.direction,
    threshold: Number(r.threshold),
    active: r.active,
    triggeredAt: r.triggered_at,
    triggeredOdds: r.triggered_odds === null ? null : Number(r.triggered_odds),
    createdAt: r.created_at,
  };
}

export const SELECTION_LABEL: Record<AlertSelection, string> = { home: "1 (domicile)", draw: "X (nul)", away: "2 (extérieur)" };
