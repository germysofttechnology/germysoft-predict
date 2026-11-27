/**
 * Historique, autopsie et Performance Lab — source réelle (Supabase).
 * Les prédictions viennent de la table predictions (RLS : consensus réservé aux
 * offres Premium et plus) ; le Performance Lab de public.get_performance.
 */
import { supabase } from "@/services/supabase/client";
import type { HistoryEntry, HistoryFilters, HistoryMatch, HistoryPage, HistoryPrediction, PredictionKind } from "@/types/history";
import { HISTORY_PAGE_SIZE } from "@/types/history";
import type { OneXTwo, PerformancePoint } from "@/types/domain";
import { buildAutopsy, type Autopsy, type AutopsyInput } from "@/lib/stats/autopsy";
import { finalizePerformance, type RawPerformance } from "@/lib/stats/performance";
import { closingLine, type OddsObservation } from "@/lib/stats/settlement";
import type { PerformanceFilters, PerformanceView } from "./DataSource";
import { parseEngineOutput } from "./engineView";

const PRED_COLUMNS =
  "kind, market, selection, probability, status, odds_observed, bookmaker, market_probability, closing_odds, closing_market_probability, settlement_note, created_at, data_quality_score, engine_version";
const MATCH_COLUMNS = `id, kickoff_at, status, home_score, away_score, decided_in, regular_home_score, regular_away_score,
  competition:competitions(id, name, kind),
  home:teams!matches_home_team_id_fkey(name),
  away:teams!matches_away_team_id_fkey(name)`;

interface PredRow {
  kind: PredictionKind;
  market: string;
  selection: string;
  probability: number;
  status: HistoryPrediction["status"];
  odds_observed: number | null;
  bookmaker: string | null;
  market_probability: number | null;
  closing_odds: number | null;
  closing_market_probability: number | null;
  settlement_note: string | null;
  created_at: string;
  data_quality_score: number | null;
  engine_version: string;
}
interface MatchRowH {
  id: string;
  kickoff_at: string;
  status: string;
  home_score: number | null;
  away_score: number | null;
  decided_in: HistoryMatch["decidedIn"];
  regular_home_score: number | null;
  regular_away_score: number | null;
  competition: { id: string; name: string; kind: string } | null;
  home: { name: string } | null;
  away: { name: string } | null;
  predictions?: PredRow[];
}

const numOrNull = (v: unknown) => (v == null ? null : Number(v));

function toMatch(r: MatchRowH): HistoryMatch {
  return {
    id: r.id,
    kickoffAt: r.kickoff_at,
    status: r.status,
    competition: { id: r.competition?.id ?? "", name: r.competition?.name ?? "" },
    homeTeam: r.home?.name ?? "Domicile",
    awayTeam: r.away?.name ?? "Extérieur",
    homeScore: r.home_score,
    awayScore: r.away_score,
    decidedIn: r.decided_in,
    regularHome: r.regular_home_score,
    regularAway: r.regular_away_score,
  };
}

const toPrediction = (p: PredRow): HistoryPrediction => ({
  market: p.market,
  selection: p.selection,
  probability: Number(p.probability),
  status: p.status,
  oddsObserved: numOrNull(p.odds_observed),
  bookmaker: p.bookmaker,
  marketProbability: numOrNull(p.market_probability),
  closingOdds: numOrNull(p.closing_odds),
  closingMarketProbability: numOrNull(p.closing_market_probability),
  note: p.settlement_note,
});

/** Regroupe les jeux de prédictions (même instant d'enregistrement), du plus ancien au plus récent. */
function versionsOf(rows: PredRow[]): { recordedAt: string; rows: PredRow[] }[] {
  const by = new Map<string, PredRow[]>();
  for (const r of rows) by.set(r.created_at, [...(by.get(r.created_at) ?? []), r]);
  return [...by.entries()].sort(([a], [b]) => Date.parse(a) - Date.parse(b)).map(([recordedAt, list]) => ({ recordedAt, rows: list }));
}

function toEntry(m: MatchRowH, kind: PredictionKind, rows: PredRow[]): HistoryEntry | null {
  const versions = versionsOf(rows);
  const last = versions[versions.length - 1];
  if (!last) return null;
  return {
    match: toMatch(m),
    kind,
    recordedAt: last.recordedAt,
    versions: versions.length,
    dataQuality: last.rows[0].data_quality_score,
    engineVersion: last.rows[0].engine_version,
    predictions: last.rows.map(toPrediction),
  };
}

async function competitions(): Promise<{ id: string; name: string }[]> {
  const { data } = await supabase!.from("competitions").select("id, name").eq("active", true).order("priority");
  return (data ?? []) as { id: string; name: string }[];
}

export async function fetchHistory(f: HistoryFilters): Promise<HistoryPage> {
  const now = new Date();
  let q = supabase!.from("matches").select(`${MATCH_COLUMNS}, predictions!inner(${PRED_COLUMNS})`, { count: "exact" }).eq("predictions.kind", f.kind);
  if (f.state === "finished") q = q.eq("status", "finished");
  else if (f.state === "void") q = q.in("status", ["cancelled", "abandoned"]);
  else q = q.in("status", ["scheduled", "live", "postponed"]);
  if (f.state !== "upcoming" && f.days != null) q = q.gte("kickoff_at", new Date(now.getTime() - f.days * 86_400_000).toISOString());
  if (f.competitionId) q = q.eq("competition_id", f.competitionId);
  const from = f.page * HISTORY_PAGE_SIZE;
  const [res, comps] = await Promise.all([
    q.order("kickoff_at", { ascending: f.state === "upcoming" }).range(from, from + HISTORY_PAGE_SIZE - 1),
    competitions(),
  ]);
  if (res.error) throw new Error(`Lecture de l'historique impossible : ${res.error.message}`);
  const rows = (res.data ?? []) as unknown as MatchRowH[];
  const entries = rows.flatMap((m) => {
    const e = toEntry(m, f.kind, m.predictions ?? []);
    return e ? [e] : [];
  });
  return { entries, total: res.count ?? entries.length, page: f.page, pageSize: HISTORY_PAGE_SIZE, competitions: comps, demo: false };
}

const ONE_X_TWO = ["home", "draw", "away"] as const;
function fairOf(obs: OddsObservation[], kickoffAt: string): OneXTwo | null {
  const line = closingLine(obs, kickoffAt);
  const v = ONE_X_TWO.map((s) => line.get(`FT_1X2|${s}`)?.marketProbability ?? null);
  return v.every((x) => x != null) ? { home: v[0]!, draw: v[1]!, away: v[2]! } : null;
}

export async function fetchAutopsy(matchId: string, kind: PredictionKind): Promise<{ entry: HistoryEntry; autopsy: Autopsy } | null> {
  const sb = supabase!;
  const [m, preds, eng, odds, ai, vals] = await Promise.all([
    sb.from("matches").select(MATCH_COLUMNS).eq("id", matchId).maybeSingle(),
    sb.from("predictions").select(PRED_COLUMNS).eq("match_id", matchId).eq("kind", kind).order("created_at"),
    sb
      .from("engine_outputs")
      .select("match_id, status, engine_version, created_at, payload")
      .eq("match_id", matchId)
      .order("created_at", { ascending: false })
      .limit(10),
    sb
      .from("odds_snapshots")
      .select("market, selection, bookmaker, odds, observed_at")
      .eq("match_id", matchId)
      .eq("market", "FT_1X2")
      .order("observed_at")
      .limit(500),
    sb
      .from("ai_outputs")
      .select("provider, status, analysis, created_at")
      .eq("match_id", matchId)
      .eq("status", "success")
      .order("created_at", { ascending: false })
      .limit(30),
    sb
      .from("value_signals")
      .select("market, selection, first_odds, first_detected_at, result")
      .eq("match_id", matchId)
      .order("first_detected_at")
      .limit(50),
  ]);
  if (m.error) throw new Error(`Lecture de la rencontre impossible : ${m.error.message}`);
  if (preds.error) throw new Error(`Lecture des prédictions impossible : ${preds.error.message}`);
  if (!m.data) return null;
  const match = m.data as unknown as MatchRowH;
  const kickoff = Date.parse(match.kickoff_at);
  const rows = (preds.data ?? []) as unknown as PredRow[];
  const entry = toEntry(match, kind, rows);
  if (!entry) return null;

  const engineRow = ((eng.data ?? []) as { match_id: string; status: string; engine_version: string; created_at: string; payload: unknown }[]).find(
    (r) => r.status === "published" && Date.parse(r.created_at) < kickoff,
  );
  const engine = engineRow ? parseEngineOutput(engineRow as Parameters<typeof parseEngineOutput>[0]) : null;

  const obs: OddsObservation[] = (
    (odds.data ?? []) as { market: string; selection: string; bookmaker: string; odds: number; observed_at: string }[]
  ).map((o, seq) => ({
    market: o.market,
    selection: o.selection,
    bookmaker: o.bookmaker,
    odds: Number(o.odds),
    observedAt: o.observed_at,
    seq,
  }));
  // Ouverture : première cote de chaque bookmaker (même calcul que la clôture, sur ces seules observations)
  const firstSeen = new Map<string, OddsObservation>();
  for (const o of obs) if (!firstSeen.has(`${o.selection}|${o.bookmaker}`)) firstSeen.set(`${o.selection}|${o.bookmaker}`, o);

  const aiLatest = new Map<string, OneXTwo>();
  for (const a of (ai.data ?? []) as { provider: string; analysis: { probabilities?: OneXTwo } | null; created_at: string }[]) {
    const p = a.analysis?.probabilities;
    if (Date.parse(a.created_at) < kickoff && p && !aiLatest.has(a.provider)) aiLatest.set(a.provider, p);
  }
  const seenValue = new Set<string>();
  const valueBets = ((vals.data ?? []) as { market: string; selection: string; first_odds: number; result: string | null }[]).filter((v) => {
    const k = `${v.market}|${v.selection}`;
    if (seenValue.has(k)) return false;
    seenValue.add(k);
    return true;
  });

  const input: AutopsyInput = {
    match: { ...entry.match, competitionKind: match.competition?.kind ?? "league" },
    kind,
    versions: versionsOf(rows).map((v) => ({ recordedAt: v.recordedAt, predictions: v.rows.map(toPrediction) })),
    engine: engine
      ? {
          expectedGoals: engine.expectedGoals,
          topScores: engine.topScores.map((s) => ({ home: s.home, away: s.away, probability: s.p })),
          scoreMatrix: engine.scoreMatrix,
          uncertaintyLevel: engine.uncertainty?.level ?? null,
          reasons: engine.reasons,
        }
      : null,
    dataQuality: entry.dataQuality,
    odds: { opening: fairOf([...firstSeen.values()], match.kickoff_at), closing: fairOf(obs, match.kickoff_at) },
    ai: [...aiLatest.entries()].map(([source, probabilities]) => ({ source, probabilities })),
    valueBets: valueBets.map((v) => ({ market: v.market, selection: v.selection, firstOdds: Number(v.first_odds), result: v.result })),
  };
  return { entry, autopsy: buildAutopsy(input) };
}

export async function fetchPerformance(f: PerformanceFilters): Promise<PerformanceView> {
  const [res, comps] = await Promise.all([
    supabase!.rpc("get_performance", { _market: f.market, _days: f.days, _competition: f.competitionId }),
    competitions(),
  ]);
  if (res.error) throw new Error(`Lecture du Performance Lab impossible : ${res.error.message}`);
  return { ...finalizePerformance(res.data as unknown as RawPerformance), competitions: comps, demo: false };
}

/**
 * Série hebdomadaire du tableau de bord (moteur, 1X2, 12 dernières semaines).
 * Une erreur de lecture ne doit jamais empêcher l'affichage du tableau de bord : série vide.
 */
export async function fetchWeeklyPerformance(): Promise<PerformancePoint[]> {
  try {
    return await weekly();
  } catch {
    return [];
  }
}

async function weekly(): Promise<PerformancePoint[]> {
  const res = await supabase!.rpc("get_performance", { _market: "FT_1X2", _days: 84, _competition: null });
  if (res.error || !res.data || !Array.isArray((res.data as { sources?: unknown }).sources)) return [];
  const report = finalizePerformance(res.data as unknown as RawPerformance);
  const engine = report.sources.find((s) => s.source === "engine");
  return (engine?.weekly ?? []).map((w) => ({
    period: new Date(`${w.week}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: "UTC" }),
    brierModel: w.brier,
    brierMarket: w.brierMarket,
    accuracy: w.accuracy,
    sampleSize: w.n,
  }));
}
