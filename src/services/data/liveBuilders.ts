/**
 * Construction des objets d'interface à partir des lignes Supabase.
 * Fonctions pures (testées) : aucune donnée n'est complétée ni inventée.
 */
import { bookmakerMargin, removeMarginProportional } from "@/lib/stats/odds";
import { mean } from "@/lib/stats/metrics";
import type { Competition, DashboardData, DataField, DataQuality, MatchInsight, MatchStatus, OddsAlert, OddsSnapshot } from "@/types/domain";

export const ALL_FIELDS: DataField[] = [
  "classement",
  "forme",
  "cotes",
  "confrontations",
  "domicile_exterieur",
  "statistiques_avancees",
  "blessures",
  "compositions",
];

export interface MatchRow {
  id: string;
  sport_id: string;
  kickoff_at: string;
  status: MatchStatus | "cancelled" | "abandoned";
  home_score: number | null;
  away_score: number | null;
  data_quality: unknown;
  last_synced_at: string | null;
  live_minute?: number | null;
  live_phase?: string | null;
  live_updated_at?: string | null;
  competition: { id: string; code: string; name: string; country: string | null; sport_id: string } | null;
  home: { id: string; name: string; short_name: string | null } | null;
  away: { id: string; name: string; short_name: string | null } | null;
}

export interface OddsRow {
  match_id: string;
  selection: string;
  bookmaker: string;
  odds: number;
  observed_at: string;
  is_opening: boolean;
}

const PALETTE = ["#2563EB", "#06B6D4", "#16A34A", "#F59E0B", "#8B9DC3", "#0EA5E9", "#22C55E", "#EAB308"];

export function competitionColor(code: string): string {
  let h = 0;
  for (const c of code) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

const shortName = (t: { name: string; short_name: string | null }) =>
  t.short_name ||
  t.name
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .map((w) => w[0])
    .join("")
    .slice(0, 3)
    .toUpperCase() ||
  t.name.slice(0, 3).toUpperCase();

export function parseDataQuality(raw: unknown, lastSyncAt: string | null): DataQuality {
  const q = (raw && typeof raw === "object" ? raw : {}) as { score?: number; available?: string[]; missing?: string[]; computed_at?: string };
  const available = (q.available ?? []).filter((f): f is DataField => (ALL_FIELDS as string[]).includes(f));
  const missing = q.missing
    ? q.missing.filter((f): f is DataField => (ALL_FIELDS as string[]).includes(f))
    : ALL_FIELDS.filter((f) => !available.includes(f));
  return {
    score: typeof q.score === "number" ? q.score : 0,
    available,
    missing,
    lastSyncAt: lastSyncAt ?? q.computed_at ?? new Date(0).toISOString(),
  };
}

interface BookSnapshot {
  snap: OddsSnapshot;
  freshness: number;
  opening: OddsSnapshot | null;
}

/** Une cote 1X2 complète et la plus récente par bookmaker, avec son ouverture quand elle est connue. */
function snapshotsPerBookmaker(rows: OddsRow[]): BookSnapshot[] {
  const byBook = new Map<string, OddsRow[]>();
  rows.forEach((r) => byBook.set(r.bookmaker, [...(byBook.get(r.bookmaker) ?? []), r]));
  const out: BookSnapshot[] = [];
  for (const [bookmaker, list] of byBook) {
    const latest = (sel: string) => list.filter((r) => r.selection === sel).sort((a, b) => b.observed_at.localeCompare(a.observed_at))[0];
    const open = (sel: string) => list.find((r) => r.selection === sel && r.is_opening);
    const [h, d, a] = [latest("home"), latest("draw"), latest("away")];
    if (!h || !d || !a) continue;
    const freshness = Math.min(...[h, d, a].map((r) => new Date(r.observed_at).getTime()));
    const observedAt = new Date(Math.max(...[h, d, a].map((r) => new Date(r.observed_at).getTime()))).toISOString();
    const [oh, od, oa] = [open("home"), open("draw"), open("away")];
    const snap: OddsSnapshot = { bookmaker, home: Number(h.odds), draw: Number(d.odds), away: Number(a.odds), observedAt };
    const opening =
      oh && od && oa ? { bookmaker, home: Number(oh.odds), draw: Number(od.odds), away: Number(oa.odds), observedAt: oh.observed_at } : null;
    out.push({ snap, freshness, opening });
  }
  return out;
}

/** Choisit, pour un match, le bookmaker dont la cote 1X2 complète est la plus récente. */
export function pickOdds(rows: OddsRow[]): { current: OddsSnapshot | null; opening: OddsSnapshot | null } {
  let best: BookSnapshot | null = null;
  for (const b of snapshotsPerBookmaker(rows)) if (!best || b.freshness > best.freshness) best = b;
  return { current: best?.snap ?? null, opening: best?.opening ?? null };
}

/** Toutes les cotes 1X2 complètes d'un match, une par bookmaker, pour le comparateur. */
export function allBookOdds(rows: OddsRow[]): OddsSnapshot[] {
  return snapshotsPerBookmaker(rows).map((b) => b.snap);
}

export function buildInsights(rows: MatchRow[], odds: OddsRow[], statsNote: string): MatchInsight[] {
  const oddsByMatch = new Map<string, OddsRow[]>();
  odds.forEach((o) => oddsByMatch.set(o.match_id, [...(oddsByMatch.get(o.match_id) ?? []), o]));
  return rows
    .filter((r) => r.competition && r.home && r.away)
    .map((r) => {
      const competition: Competition = {
        id: r.competition!.id,
        name: r.competition!.name,
        country: r.competition!.country ?? "",
        sport: "football",
        color: competitionColor(r.competition!.code),
      };
      const { current, opening } = pickOdds(oddsByMatch.get(r.id) ?? []);
      const vec = current ? [current.home, current.draw, current.away] : null;
      const market = vec ? removeMarginProportional(vec) : null;
      const status: MatchStatus = r.status === "cancelled" || r.status === "abandoned" ? "postponed" : r.status;
      return {
        match: {
          id: r.id,
          sport: "football",
          competitionId: competition.id,
          kickoff: r.kickoff_at,
          home: { id: r.home!.id, name: r.home!.name, shortName: shortName(r.home!) },
          away: { id: r.away!.id, name: r.away!.name, shortName: shortName(r.away!) },
          status,
          score: r.home_score != null || r.away_score != null ? { home: r.home_score, away: r.away_score } : null,
          dataQuality: parseDataQuality(r.data_quality, r.last_synced_at),
          live:
            r.live_updated_at || r.live_minute != null || r.live_phase
              ? { minute: r.live_minute ?? null, phase: r.live_phase ?? null, updatedAt: r.live_updated_at ?? null }
              : null,
        },
        competition,
        stats: null,
        statsNote,
        aiEstimates: [],
        consensus: null,
        odds: current,
        bookOdds: allBookOdds(oddsByMatch.get(r.id) ?? []),
        openingOdds: opening,
        marketProbabilities: market ? { home: market[0], draw: market[1], away: market[2] } : null,
        bookmakerMargin: vec ? bookmakerMargin(vec) : null,
        bestValue: null,
      } satisfies MatchInsight;
    });
}

export function buildOddsAlerts(insights: MatchInsight[], thresholdPct = 5): OddsAlert[] {
  const out: OddsAlert[] = [];
  for (const i of insights) {
    if (!i.odds || !i.openingOdds) continue;
    for (const s of ["home", "draw", "away"] as const) {
      const from = i.openingOdds[s];
      const to = i.odds[s];
      const changePct = ((to - from) / from) * 100;
      if (Math.abs(changePct) >= thresholdPct) {
        out.push({
          id: `${i.match.id}-${s}`,
          matchId: i.match.id,
          label: `${i.match.home.name} – ${i.match.away.name}`,
          selection: s,
          from,
          to,
          changePct,
          observedAt: i.odds.observedAt,
        });
      }
    }
  }
  return out.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
}

export function buildDashboard(insights: MatchInsight[]): DashboardData {
  const comps = new Map<string, { competition: Competition; predictions: number; matches: number }>();
  insights.forEach((i) => {
    const c = comps.get(i.competition.id) ?? { competition: i.competition, predictions: 0, matches: 0 };
    c.matches += 1;
    if (i.stats) c.predictions += 3;
    comps.set(i.competition.id, c);
  });
  const syncs = insights.map((i) => i.match.dataQuality.lastSyncAt).filter((d) => d && d > "2000");
  return {
    generatedAt: new Date().toISOString(),
    summary: {
      matchesToday: insights.length,
      matchesAnalyzed: insights.filter((i) => i.stats).length,
      predictionsAvailable: insights.filter((i) => i.stats).length * 3,
      valueBets: insights.filter((i) => i.bestValue && i.match.status === "scheduled").length,
      analysesRunning: 0,
    },
    insights,
    byCompetition: [...comps.values()].sort((a, b) => b.matches - a.matches),
    performance: [],
    oddsAlerts: buildOddsAlerts(insights),
    recentAnalyses: [],
    dataQuality: {
      averageScore: insights.length ? Math.round(mean(insights.map((i) => i.match.dataQuality.score))) : 0,
      coverage: ALL_FIELDS.map((field) => ({
        field,
        coverage: insights.length ? insights.filter((i) => i.match.dataQuality.available.includes(field)).length / insights.length : 0,
      })).sort((a, b) => b.coverage - a.coverage),
      lastSyncAt: syncs.length ? syncs.sort().at(-1)! : null,
    },
  };
}
