import { describe, expect, it } from "vitest";
import { buildWeeklyReport, REPORT_WINDOW_MS } from "./weekly";
import type { ScoreFacts } from "@/lib/stats/settlement";

const NOW = new Date("2026-12-21T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000).toISOString();
const won: ScoreFacts = { status: "finished", home: 2, away: 0, decidedIn: "regular", regularHome: 2, regularAway: 0, competitionKind: "league" } as ScoreFacts;
const pending: ScoreFacts = { status: "scheduled", home: null, away: null, decidedIn: null, regularHome: null, regularAway: null, competitionKind: "league" } as ScoreFacts;

describe("buildWeeklyReport", () => {
  it("fenêtre de 7 jours se terminant à la date du rapport", () => {
    const r = buildWeeklyReport([], [], NOW);
    expect(r.windowEnd.getTime()).toBe(NOW.getTime());
    expect(r.windowEnd.getTime() - r.windowStart.getTime()).toBe(REPORT_WINDOW_MS);
  });

  it("ne compte que les sélections saisies pendant la période", () => {
    const entries = [
      { createdAt: daysAgo(1), market: "FT_1X2", selection: "home", odds: 2, stake: 10, facts: won },
      { createdAt: daysAgo(9), market: "FT_1X2", selection: "home", odds: 2, stake: 10, facts: won },
    ];
    const r = buildWeeklyReport(entries, [], NOW);
    expect(r.journal.count).toBe(1);
    expect(r.journal.won).toBe(1);
    expect(r.journal.net).toBe(10);
  });

  it("sélection non réglée : comptée en attente, sans résultat net", () => {
    const r = buildWeeklyReport([{ createdAt: daysAgo(2), market: "FT_1X2", selection: "away", odds: 3, stake: 5, facts: pending }], [], NOW);
    expect(r.journal.pending).toBe(1);
    expect(r.journal.net).toBe(0);
    expect(r.journal.roi).toBeNull();
  });

  it("alertes : déclenchées sur 7 jours, actives comptées à part", () => {
    const alerts = [
      { active: false, triggeredAt: daysAgo(3) },
      { active: false, triggeredAt: daysAgo(20) },
      { active: true, triggeredAt: null },
    ];
    const r = buildWeeklyReport([], alerts, NOW);
    expect(r.alertsTriggered).toBe(1);
    expect(r.alertsActive).toBe(1);
  });
});
