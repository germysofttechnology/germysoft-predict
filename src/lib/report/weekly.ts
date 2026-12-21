import { journalSummary, settleBet, type JournalSummary } from "@/lib/stats/journal";
import type { ScoreFacts } from "@/lib/stats/settlement";

/** Durée du rapport : 7 jours glissants. */
export const REPORT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface ReportEntry {
  createdAt: string;
  market: string;
  selection: string;
  odds: number;
  stake: number;
  facts: ScoreFacts;
}

export interface ReportAlert {
  active: boolean;
  triggeredAt: string | null;
}

export interface WeeklyReport {
  windowStart: Date;
  windowEnd: Date;
  /** Sélections saisies pendant la période, avec leur état à la date du rapport. */
  journal: JournalSummary;
  alertsTriggered: number;
  alertsActive: number;
}

/**
 * Rapport des 7 derniers jours. Les résultats sont ceux mesurés à la date du rapport ;
 * une espérance n'est jamais présentée comme un gain.
 */
export function buildWeeklyReport(entries: readonly ReportEntry[], alerts: readonly ReportAlert[], now: Date): WeeklyReport {
  const end = now.getTime();
  const start = end - REPORT_WINDOW_MS;
  const inWindow = (iso: string | null) => {
    if (!iso) return false;
    const t = new Date(iso).getTime();
    return Number.isFinite(t) && t > start && t <= end;
  };
  const selected = entries.filter((e) => inWindow(e.createdAt)).map((e) => {
    const settled = settleBet({ market: e.market, selection: e.selection, odds: e.odds, stake: e.stake, facts: e.facts });
    return { status: settled.status, stake: e.stake, net: settled.net };
  });
  return {
    windowStart: new Date(start),
    windowEnd: new Date(end),
    journal: journalSummary(selected),
    alertsTriggered: alerts.filter((a) => inWindow(a.triggeredAt)).length,
    alertsActive: alerts.filter((a) => a.active).length,
  };
}
