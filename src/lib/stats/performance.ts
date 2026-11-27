/**
 * Performance Lab.
 *
 * 1. `aggregatePerformance` : statistiques suffisantes (effectifs et sommes) —
 *    copie exacte de public.get_performance (migration history_performance),
 *    utilisée par la démonstration. Parité vérifiée sur
 *    supabase/tests/performance_vectors.json.
 * 2. `finalizePerformance` : moyennes, intervalles de confiance à 95 %,
 *    calibration, verdicts. Seule implémentation, commune à la démo et au réel.
 *
 * Prédiction évaluée : dernier jeu enregistré avant le coup d'envoi pour chaque
 * (rencontre, source, marché), complet et réglé. Brier multi-classes Σ(p − o)²
 * (0 parfait, 2 pire pour le 1X2) ; log loss −ln p(issue). Référence « marché » :
 * probabilités sans marge à la clôture. Référence « naïve » : fréquences observées
 * sur l'échantillon (évaluée sur ce même échantillon, donc avantagée).
 */
import { marketSelections } from "./settlement";

// ─── Statistiques suffisantes (format de la base) ─────────────────────

export interface AggStats {
  n: number;
  sum_ll: number;
  sum_ll2: number;
  sum_brier: number;
  sum_brier2: number;
  hits: number;
  n_paired: number;
  sum_ll_market: number;
  sum_brier_market: number;
  sum_dll: number;
  sum_dll2: number;
  sum_dbrier: number;
  sum_dbrier2: number;
  outcomes: Record<string, number>;
}

export interface RawSource {
  source: string;
  overall: AggStats | null;
  by_market: (AggStats & { market: string })[];
  by_competition: (AggStats & { competition_id: string; name: string })[];
  calibration: { bin: number; n: number; sum_p: number; wins: number }[];
  weekly: { week: string; n: number; sum_brier: number; hits: number; n_market: number; sum_brier_market: number }[];
}

export interface RawRoi {
  n: number;
  wins: number;
  sum_r: number;
  sum_r2: number;
}

export interface RawValue extends RawRoi {
  sum_odds: number;
  sum_ev: number;
  n_clv: number;
  sum_clv: number;
  sum_clv2: number;
  n_close: number;
  beat_close: number;
  clean: RawRoi;
  flagged: RawRoi;
  pending: number;
}

export interface RawBacktest {
  competition_id: string;
  name: string;
  run_at: string;
  engine_version: string;
  validation: Record<string, unknown>;
  history: { at: string; logLoss: number | null; baselineLogLoss: number | null; passed: boolean | null }[];
}

export interface RawAiSource {
  source: string;
  window_days: number;
  n: number;
  log_loss: number | null;
  brier: number | null;
  n_paired: number;
  delta_log_loss: number | null;
  computed_at: string;
}

export interface RawPerformance {
  market: string;
  days: number | null;
  competition: string | null;
  generated_at: string;
  sources: RawSource[];
  value: RawValue;
  backtests: RawBacktest[];
  ai: RawAiSource[];
}

// ─── Agrégation (démo) ────────────────────────────────────────────────

export interface EvalRow {
  matchId: string;
  kind: string;
  market: string;
  /** Instant d'enregistrement du jeu de prédictions (identique pour toutes les issues d'un jeu). */
  createdAt: string;
  selection: string;
  probability: number;
  status: "pending" | "won" | "lost" | "void" | "unsettled";
  closingMarketProbability: number | null;
  kickoffAt: string;
  competitionId: string;
}

export interface ValueRow {
  id: number;
  matchId: string;
  market: string;
  selection: string;
  firstOdds: number;
  firstExpectedValue: number;
  firstDetectedAt: string;
  result: "won" | "lost" | "void" | "unsettled" | null;
  closingOdds: number | null;
  closingMarketProbability: number | null;
  flags: string[];
  kickoffAt: string;
  competitionId: string;
}

export interface AggregateOptions {
  market: string;
  days: number | null;
  competitionId: string | null;
  competitionNames: Record<string, string>;
  now?: Date;
}

const EPS = 1e-12;
const clampLog = (p: number) => -Math.log(Math.min(1 - EPS, Math.max(EPS, p)));

/** Lundi (UTC) de la semaine du coup d'envoi, au format AAAA-MM-JJ (date_trunc('week')). */
export function weekKey(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

interface ScoredSet {
  matchId: string;
  kind: string;
  market: string;
  kickoffAt: string;
  competitionId: string;
  outcome: string;
  brier: number;
  ll: number;
  llM: number | null;
  brierM: number | null;
  hit: boolean;
  rows: EvalRow[];
}

function emptyAgg(): AggStats {
  return {
    n: 0,
    sum_ll: 0,
    sum_ll2: 0,
    sum_brier: 0,
    sum_brier2: 0,
    hits: 0,
    n_paired: 0,
    sum_ll_market: 0,
    sum_brier_market: 0,
    sum_dll: 0,
    sum_dll2: 0,
    sum_dbrier: 0,
    sum_dbrier2: 0,
    outcomes: {},
  };
}

function addToAgg(a: AggStats, s: ScoredSet) {
  a.n++;
  a.sum_ll += s.ll;
  a.sum_ll2 += s.ll * s.ll;
  a.sum_brier += s.brier;
  a.sum_brier2 += s.brier * s.brier;
  if (s.hit) a.hits++;
  if (s.llM != null && s.brierM != null) {
    a.n_paired++;
    a.sum_ll_market += s.llM;
    a.sum_brier_market += s.brierM;
    a.sum_dll += s.ll - s.llM;
    a.sum_dll2 += (s.ll - s.llM) ** 2;
    a.sum_dbrier += s.brier - s.brierM;
    a.sum_dbrier2 += (s.brier - s.brierM) ** 2;
  }
  a.outcomes[s.outcome] = (a.outcomes[s.outcome] ?? 0) + 1;
}

function inWindow(kickoffAt: string, opts: AggregateOptions): boolean {
  const now = (opts.now ?? new Date()).getTime();
  if (opts.days != null && Date.parse(kickoffAt) < now - opts.days * 86_400_000) return false;
  return true;
}

export function aggregatePerformance(
  rows: readonly EvalRow[],
  values: readonly ValueRow[],
  opts: AggregateOptions,
): Pick<RawPerformance, "sources" | "value"> {
  // Base : prédictions gagnées ou perdues, dans la période et la compétition
  const base = rows.filter(
    (r) =>
      (r.status === "won" || r.status === "lost") &&
      inWindow(r.kickoffAt, opts) &&
      (opts.competitionId == null || r.competitionId === opts.competitionId),
  );
  // Dernier jeu par (rencontre, source, marché)
  const lastAt = new Map<string, number>();
  for (const r of base) {
    const k = `${r.matchId}|${r.kind}|${r.market}`;
    lastAt.set(k, Math.max(lastAt.get(k) ?? -Infinity, Date.parse(r.createdAt)));
  }
  const groups = new Map<string, EvalRow[]>();
  for (const r of base) {
    const k = `${r.matchId}|${r.kind}|${r.market}`;
    if (Date.parse(r.createdAt) !== lastAt.get(k)) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const scored: ScoredSet[] = [];
  for (const list of groups.values()) {
    const sels = marketSelections(list[0].market);
    const won = list.filter((r) => r.status === "won");
    if (!sels || won.length !== 1 || list.length !== sels.length) continue;
    const pWon = won[0].probability;
    const pMax = Math.max(...list.map((r) => r.probability));
    const brier = list.reduce((s, r) => s + (r.probability - (r.status === "won" ? 1 : 0)) ** 2, 0);
    const withCp = list.filter((r) => r.closingMarketProbability != null);
    const complete = withCp.length === list.length;
    const cpWon = won[0].closingMarketProbability;
    const brierCp = withCp.reduce((s, r) => s + (r.closingMarketProbability! - (r.status === "won" ? 1 : 0)) ** 2, 0);
    scored.push({
      matchId: list[0].matchId,
      kind: list[0].kind,
      market: list[0].market,
      kickoffAt: list.map((r) => r.kickoffAt).sort()[0],
      competitionId: list[0].competitionId,
      outcome: won[0].selection,
      brier,
      ll: clampLog(pWon),
      llM: complete && cpWon != null ? clampLog(cpWon) : null,
      brierM: complete ? brierCp : null,
      hit: pWon >= pMax,
      rows: list,
    });
  }

  const kinds = [...new Set(scored.map((s) => s.kind))].sort(
    (a, b) => Number(a !== "engine") - Number(b !== "engine") || (a < b ? -1 : a > b ? 1 : 0),
  );
  const sources: RawSource[] = kinds.map((kind) => {
    const mine = scored.filter((s) => s.kind === kind);
    const selected = mine.filter((s) => s.market === opts.market);
    let overall: AggStats | null = null;
    if (selected.length) {
      overall = emptyAgg();
      for (const s of selected) addToAgg(overall, s);
    }
    const byMarket = new Map<string, AggStats>();
    for (const s of mine) {
      const a = byMarket.get(s.market) ?? emptyAgg();
      addToAgg(a, s);
      byMarket.set(s.market, a);
    }
    const byComp = new Map<string, AggStats>();
    for (const s of selected) {
      const a = byComp.get(s.competitionId) ?? emptyAgg();
      addToAgg(a, s);
      byComp.set(s.competitionId, a);
    }
    const calib = new Map<number, { bin: number; n: number; sum_p: number; wins: number }>();
    for (const s of selected)
      for (const r of s.rows) {
        const bin = Math.min(9, Math.floor(r.probability * 10));
        const c = calib.get(bin) ?? { bin, n: 0, sum_p: 0, wins: 0 };
        c.n++;
        c.sum_p += r.probability;
        if (r.status === "won") c.wins++;
        calib.set(bin, c);
      }
    const weekly = new Map<string, RawSource["weekly"][number]>();
    for (const s of selected) {
      const week = weekKey(s.kickoffAt);
      const w = weekly.get(week) ?? { week, n: 0, sum_brier: 0, hits: 0, n_market: 0, sum_brier_market: 0 };
      w.n++;
      w.sum_brier += s.brier;
      if (s.hit) w.hits++;
      if (s.brierM != null) {
        w.n_market++;
        w.sum_brier_market += s.brierM;
      }
      weekly.set(week, w);
    }
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    return {
      source: kind,
      overall,
      by_market: [...byMarket.entries()].sort(([a], [b]) => cmp(a, b)).map(([market, a]) => ({ market, ...a })),
      by_competition: [...byComp.entries()]
        .map(([competition_id, a]) => ({ competition_id, name: opts.competitionNames[competition_id] ?? competition_id, ...a }))
        .sort((a, b) => cmp(a.name, b.name) || cmp(a.competition_id, b.competition_id)),
      calibration: [...calib.values()].sort((a, b) => a.bin - b.bin),
      weekly: [...weekly.values()].sort((a, b) => cmp(a.week, b.week)),
    };
  });

  // Value bets : première détection de chaque (rencontre, marché, sélection)
  const firstByKey = new Map<string, ValueRow>();
  for (const v of values) {
    if (!inWindow(v.kickoffAt, opts) || (opts.competitionId != null && v.competitionId !== opts.competitionId)) continue;
    const k = `${v.matchId}|${v.market}|${v.selection}`;
    const cur = firstByKey.get(k);
    const t = Date.parse(v.firstDetectedAt);
    if (!cur || t < Date.parse(cur.firstDetectedAt) || (t === Date.parse(cur.firstDetectedAt) && v.id < cur.id)) firstByKey.set(k, v);
  }
  const firsts = [...firstByKey.values()];
  const settled = firsts.filter((v) => v.result === "won" || v.result === "lost");
  const roi = (list: ValueRow[]): RawRoi => {
    let sum_r = 0;
    let sum_r2 = 0;
    let wins = 0;
    for (const v of list) {
      const r = v.result === "won" ? v.firstOdds - 1 : -1;
      sum_r += r;
      sum_r2 += r * r;
      if (v.result === "won") wins++;
    }
    return { n: list.length, wins, sum_r, sum_r2 };
  };
  const all = roi(settled);
  let sum_odds = 0;
  let sum_ev = 0;
  let n_clv = 0;
  let sum_clv = 0;
  let sum_clv2 = 0;
  let n_close = 0;
  let beat_close = 0;
  for (const v of settled) {
    sum_odds += v.firstOdds;
    sum_ev += v.firstExpectedValue;
    if (v.closingMarketProbability != null) {
      const clv = v.firstOdds * v.closingMarketProbability - 1;
      n_clv++;
      sum_clv += clv;
      sum_clv2 += clv * clv;
    }
    if (v.closingOdds != null) {
      n_close++;
      if (v.firstOdds > v.closingOdds) beat_close++;
    }
  }
  const value: RawValue = {
    ...all,
    sum_odds,
    sum_ev,
    n_clv,
    sum_clv,
    sum_clv2,
    n_close,
    beat_close,
    clean: roi(settled.filter((v) => v.flags.length === 0)),
    flagged: roi(settled.filter((v) => v.flags.length > 0)),
    pending: firsts.filter((v) => v.result == null || v.result === "unsettled").length,
  };
  return { sources, value };
}

// ─── Finalisation (démo et réel) ──────────────────────────────────────

export interface Estimate {
  mean: number;
  low: number;
  high: number;
  n: number;
}

export interface Proportion {
  value: number;
  low: number;
  high: number;
  n: number;
}

/** Moyenne et intervalle de confiance à 95 % (approximation normale, écart-type d'échantillon). */
export function meanEstimate(n: number, sum: number, sum2: number): Estimate | null {
  if (n <= 0) return null;
  const mean = sum / n;
  if (n < 2) return { mean, low: mean, high: mean, n };
  const variance = Math.max(0, (sum2 - n * mean * mean) / (n - 1));
  const half = 1.96 * Math.sqrt(variance / n);
  return { mean, low: mean - half, high: mean + half, n };
}

/** Proportion et intervalle de Wilson à 95 %. */
export function wilson(k: number, n: number, z = 1.96): Proportion | null {
  if (n <= 0) return null;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { value: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half), n };
}

export type Verdict = "better" | "worse" | "similar" | "insufficient" | "no_market";

/** Minimum de rencontres appariées avant de conclure. */
export const MIN_PAIRED_FOR_VERDICT = 30;

/** Écart de log loss (source − marché) : négatif = meilleur que le marché. */
export function verdictFromDelta(delta: Estimate | null): Verdict {
  if (!delta || delta.n === 0) return "no_market";
  if (delta.n < MIN_PAIRED_FOR_VERDICT) return "insufficient";
  if (delta.high < 0) return "better";
  if (delta.low > 0) return "worse";
  return "similar";
}

export const VERDICT_LABELS: Record<Verdict, string> = {
  better: "Meilleure que le marché (écart significatif)",
  worse: "Moins bonne que le marché (écart significatif)",
  similar: "Pas de différence significative avec le marché",
  insufficient: `Échantillon trop petit pour conclure (moins de ${MIN_PAIRED_FOR_VERDICT} rencontres avec cote de clôture)`,
  no_market: "Aucune cote de clôture pour comparer au marché",
};

/** Référence naïve : prévoir les fréquences observées. */
export function naiveScores(outcomes: Record<string, number>, selections: readonly string[]): { logLoss: number; brier: number } | null {
  const n = selections.reduce((s, k) => s + (outcomes[k] ?? 0), 0);
  if (n === 0) return null;
  const f = selections.map((k) => (outcomes[k] ?? 0) / n);
  return { logLoss: -f.reduce((s, x) => (x > 0 ? s + x * Math.log(x) : s), 0), brier: 1 - f.reduce((s, x) => s + x * x, 0) };
}

export interface MetricSummary {
  n: number;
  logLoss: Estimate | null;
  brier: Estimate | null;
  favoriteHit: Proportion | null;
  marketLogLoss: number | null;
  marketBrier: number | null;
  nPaired: number;
  deltaLogLoss: Estimate | null;
  deltaBrier: Estimate | null;
  naive: { logLoss: number; brier: number } | null;
  verdict: Verdict;
}

export function summarize(a: AggStats | null, market: string): MetricSummary | null {
  if (!a || a.n === 0) return null;
  const delta = meanEstimate(a.n_paired, a.sum_dll, a.sum_dll2);
  return {
    n: a.n,
    logLoss: meanEstimate(a.n, a.sum_ll, a.sum_ll2),
    brier: meanEstimate(a.n, a.sum_brier, a.sum_brier2),
    favoriteHit: wilson(a.hits, a.n),
    marketLogLoss: a.n_paired ? a.sum_ll_market / a.n_paired : null,
    marketBrier: a.n_paired ? a.sum_brier_market / a.n_paired : null,
    nPaired: a.n_paired,
    deltaLogLoss: delta,
    deltaBrier: meanEstimate(a.n_paired, a.sum_dbrier, a.sum_dbrier2),
    naive: naiveScores(a.outcomes, marketSelections(market) ?? Object.keys(a.outcomes)),
    verdict: verdictFromDelta(delta),
  };
}

export interface CalibrationBin {
  bin: number;
  label: string;
  n: number;
  predicted: number;
  observed: number;
  low: number;
  high: number;
}

export interface SourcePerformance {
  source: string;
  summary: MetricSummary | null;
  byMarket: ({ market: string } & MetricSummary)[];
  byCompetition: ({ competitionId: string; name: string } & MetricSummary)[];
  calibration: CalibrationBin[];
  /** Écart de calibration moyen pondéré (ECE), en points de probabilité. */
  ece: number | null;
  weekly: { week: string; n: number; brier: number; brierMarket: number | null; accuracy: number }[];
}

export interface ValuePerformance {
  n: number;
  pending: number;
  hitRate: Proportion | null;
  roi: Estimate | null;
  averageOdds: number | null;
  /** Espérance moyenne annoncée à la première détection (à comparer au rendement réalisé). */
  averageExpectedValue: number | null;
  clv: Estimate | null;
  beatClosing: Proportion | null;
  clean: { n: number; hitRate: Proportion | null; roi: Estimate | null };
  flagged: { n: number; hitRate: Proportion | null; roi: Estimate | null };
}

export interface BacktestSummary {
  competitionId: string;
  name: string;
  runAt: string;
  engineVersion: string;
  method: string | null;
  passed: boolean;
  from: string | null;
  to: string | null;
  scoredMatches: number;
  logLoss: number | null;
  brier: number | null;
  baselineLogLoss: number | null;
  baselineBrier: number | null;
  models: { id: string; label: string; logLoss: number; brier: number; n: number; eligible: boolean; weight: number }[];
  reliability: { bin: string; predicted: number; observed: number; n: number }[];
  history: { at: string; logLoss: number | null; baselineLogLoss: number | null; passed: boolean | null }[];
}

export interface PerformanceReport {
  market: string;
  days: number | null;
  competitionId: string | null;
  generatedAt: string;
  sources: SourcePerformance[];
  value: ValuePerformance;
  backtests: BacktestSummary[];
  ai: RawAiSource[];
}

const roiOf = (r: RawRoi) => ({ n: r.n, hitRate: wilson(r.wins, r.n), roi: meanEstimate(r.n, r.sum_r, r.sum_r2) });

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function backtestOf(b: RawBacktest): BacktestSummary {
  const v = b.validation as Record<string, unknown>;
  const ens = (v.ensemble ?? null) as { logLoss?: number; brier?: number } | null;
  const base = (v.baseline ?? null) as { logLoss?: number; brier?: number } | null;
  const models = Array.isArray(v.models) ? (v.models as BacktestSummary["models"]) : [];
  const reliability = Array.isArray(v.reliability) ? (v.reliability as BacktestSummary["reliability"]) : [];
  return {
    competitionId: b.competition_id,
    name: b.name,
    runAt: b.run_at,
    engineVersion: b.engine_version,
    method: typeof v.method === "string" ? v.method : null,
    passed: v.passed === true,
    from: typeof v.from === "string" ? v.from : null,
    to: typeof v.to === "string" ? v.to : null,
    scoredMatches: num(v.scoredMatches) ?? 0,
    logLoss: num(ens?.logLoss),
    brier: num(ens?.brier),
    baselineLogLoss: num(base?.logLoss),
    baselineBrier: num(base?.brier),
    models: models.filter((m) => m && typeof m.logLoss === "number"),
    reliability: reliability.filter((r) => r && typeof r.n === "number" && r.n > 0),
    history: b.history.map((h) => ({ at: h.at, logLoss: num(h.logLoss), baselineLogLoss: num(h.baselineLogLoss), passed: h.passed ?? null })),
  };
}

export function finalizePerformance(raw: RawPerformance): PerformanceReport {
  const sources: SourcePerformance[] = raw.sources.map((s) => {
    const calibration: CalibrationBin[] = s.calibration
      .filter((c) => c.n > 0)
      .map((c) => {
        const w = wilson(c.wins, c.n)!;
        return {
          bin: c.bin,
          label: `${c.bin * 10}–${c.bin * 10 + 10} %`,
          n: c.n,
          predicted: c.sum_p / c.n,
          observed: c.wins / c.n,
          low: w.low,
          high: w.high,
        };
      });
    const total = calibration.reduce((t, c) => t + c.n, 0);
    return {
      source: s.source,
      summary: summarize(s.overall, raw.market),
      byMarket: s.by_market.flatMap((m) => {
        const sm = summarize(m, m.market);
        return sm ? [{ market: m.market, ...sm }] : [];
      }),
      byCompetition: s.by_competition.flatMap((c) => {
        const sm = summarize(c, raw.market);
        return sm ? [{ competitionId: c.competition_id, name: c.name, ...sm }] : [];
      }),
      calibration,
      ece: total ? calibration.reduce((t, c) => t + (c.n / total) * Math.abs(c.observed - c.predicted), 0) : null,
      weekly: s.weekly.map((w) => ({
        week: w.week,
        n: w.n,
        brier: w.sum_brier / w.n,
        brierMarket: w.n_market ? w.sum_brier_market / w.n_market : null,
        accuracy: w.hits / w.n,
      })),
    };
  });
  const v = raw.value;
  return {
    market: raw.market,
    days: raw.days,
    competitionId: raw.competition,
    generatedAt: raw.generated_at,
    sources,
    value: {
      n: v.n,
      pending: v.pending,
      hitRate: wilson(v.wins, v.n),
      roi: meanEstimate(v.n, v.sum_r, v.sum_r2),
      averageOdds: v.n ? v.sum_odds / v.n : null,
      averageExpectedValue: v.n ? v.sum_ev / v.n : null,
      clv: meanEstimate(v.n_clv, v.sum_clv, v.sum_clv2),
      beatClosing: wilson(v.beat_close, v.n_close),
      clean: roiOf(v.clean),
      flagged: roiOf(v.flagged),
    },
    backtests: raw.backtests.map(backtestOf),
    ai: raw.ai,
  };
}

/** Marchés évaluables proposés dans l'interface. */
export const EVALUATED_MARKETS = [
  { code: "FT_1X2", label: "Résultat 1X2" },
  { code: "DNB", label: "Remboursé si nul" },
  { code: "OU_1.5", label: "Plus/moins 1,5 but" },
  { code: "OU_2.5", label: "Plus/moins 2,5 buts" },
  { code: "OU_3.5", label: "Plus/moins 3,5 buts" },
  { code: "BTTS", label: "Les deux équipes marquent" },
] as const;

export const SOURCE_LABELS: Record<string, string> = {
  engine: "Moteur statistique",
  consensus: "Consensus",
  "germysoft-stats": "Moteur statistique",
  openai: "GPT (OpenAI)",
  anthropic: "Claude (Anthropic)",
  deepseek: "DeepSeek",
};
