/**
 * Conversion entre la base et le moteur, et préparation des enregistrements.
 * Module pur : testé par Vitest, exécuté par l'Edge Function stats-engine.
 */
import {
  type EngineResult,
  expectedValue,
  type Fixture,
  type FixturePrediction,
  type HistoricalMatch,
  marginFreeProbabilities,
  type ModelDefinition,
  trainedSoftmaxModel,
} from "../../_shared/engine/index.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export interface OddsRow {
  match_id: string;
  market: string;
  selection: string;
  bookmaker: string;
  odds: number;
  observed_at: string;
}

export interface TrainingData {
  competition: { id: string; code: string; name: string };
  settings: Record<string, unknown> | null;
  models: { id: string; kind: string; enabled: boolean; label: string; parameters: Record<string, unknown> }[];
  history: [string, number, string, string, number, number][];
  fixtures: { id: string; kickoff: number; home: string; away: string; home_name: string; away_name: string; data_quality: number | null }[];
  odds: OddsRow[];
}

export function parseTrainingData(raw: Any): {
  history: HistoricalMatch[];
  fixtures: Fixture[];
  settings: Record<string, unknown>;
  extraModels: ModelDefinition[];
  odds: OddsRow[];
  names: Map<string, string>;
} {
  const data = raw as TrainingData;
  const history: HistoricalMatch[] = (data.history ?? []).map(([id, kickoff, home, away, hg, ag]) => ({
    id: String(id),
    kickoff: Number(kickoff),
    home: String(home),
    away: String(away),
    homeGoals: Number(hg),
    awayGoals: Number(ag),
  }));
  const names = new Map<string, string>();
  const fixtures: Fixture[] = (data.fixtures ?? []).map((f) => {
    names.set(String(f.home), f.home_name);
    names.set(String(f.away), f.away_name);
    return {
      id: String(f.id),
      kickoff: Number(f.kickoff),
      home: String(f.home),
      away: String(f.away),
      homeName: f.home_name,
      awayName: f.away_name,
      dataQuality: f.data_quality == null ? null : Number(f.data_quality),
    };
  });
  const models = data.models ?? [];
  const disabledModels = models.filter((m) => !m.enabled).map((m) => m.id);
  const extraModels = models
    .filter((m) => m.kind === "trained" && m.enabled)
    .map((m) =>
      trainedSoftmaxModel({
        id: m.id,
        label: m.label,
        weights: (m.parameters?.weights as number[][]) ?? [],
        bias: (m.parameters?.bias as number[]) ?? [],
      }),
    )
    .filter((m): m is ModelDefinition => m != null);
  return { history, fixtures, settings: { ...(data.settings ?? {}), disabledModels }, extraModels, odds: data.odds ?? [], names };
}

export interface MarketQuote {
  /** Meilleure cote disponible et son bookmaker. */
  best: number;
  bookmaker: string;
  /** Probabilité implicite moyenne sans marge (bookmakers ayant coté toutes les issues). */
  marketProbability: number | null;
}

const MARKET_SELECTIONS: Record<string, string[]> = {
  FT_1X2: ["home", "draw", "away"],
  DNB: ["home", "away"],
  "OU_1.5": ["over", "under"],
  "OU_2.5": ["over", "under"],
  "OU_3.5": ["over", "under"],
  BTTS: ["yes", "no"],
};

/** Résumé des cotes d'une rencontre : clé « MARCHÉ|sélection ». */
export function summarizeOdds(rows: readonly OddsRow[]): Map<string, MarketQuote> {
  const out = new Map<string, MarketQuote>();
  for (const [market, selections] of Object.entries(MARKET_SELECTIONS)) {
    const forMarket = rows.filter((r) => r.market === market && selections.includes(r.selection) && Number(r.odds) > 1);
    if (!forMarket.length) continue;
    // Probabilités sans marge, moyennées sur les bookmakers complets
    const byBook = new Map<string, Map<string, number>>();
    forMarket.forEach((r) => {
      const m = byBook.get(r.bookmaker) ?? new Map<string, number>();
      m.set(r.selection, Number(r.odds));
      byBook.set(r.bookmaker, m);
    });
    const sums = new Array<number>(selections.length).fill(0);
    let complete = 0;
    for (const m of byBook.values()) {
      if (!selections.every((s) => m.has(s))) continue;
      const fair = marginFreeProbabilities(selections.map((s) => m.get(s)!));
      fair.forEach((p, i) => (sums[i] += p));
      complete++;
    }
    selections.forEach((s, i) => {
      const quotes = forMarket.filter((r) => r.selection === s);
      if (!quotes.length) return;
      const top = quotes.reduce((a, b) => (Number(b.odds) > Number(a.odds) ? b : a));
      out.set(`${market}|${s}`, { best: Number(top.odds), bookmaker: top.bookmaker, marketProbability: complete ? sums[i] / complete : null });
    });
  }
  return out;
}

const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const r3 = (x: number) => Math.round(x * 1e3) / 1e3;

/** Marchés enregistrés comme prédictions immuables (DC exclu : redondant avec le 1X2). */
export const PREDICTION_MARKETS = ["FT_1X2", "DNB", "OU_1.5", "OU_2.5", "OU_3.5", "BTTS"];

export interface IngestOutput {
  match_id: string;
  status: FixturePrediction["status"];
  reason: string | null;
  probabilities: { home: number; draw: number; away: number } | null;
  uncertainty_level: string | null;
  data_quality: number | null;
  payload: Record<string, unknown>;
  model_estimates: { model: string; market: string; selection: string; probability: number }[];
  predictions: {
    market: string;
    selection: string;
    probability: number;
    odds_observed: number | null;
    bookmaker: string | null;
    market_probability: number | null;
    expected_value: number | null;
  }[];
  consensus: Record<string, unknown>;
  inputs_snapshot: Record<string, unknown>;
}

function roundDeep(value: unknown): unknown {
  if (typeof value === "number") return Number.isFinite(value) ? r5(value) : null;
  if (Array.isArray(value)) return value.map(roundDeep);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, roundDeep(v)]));
  return value;
}

export function buildOutputs(result: EngineResult, fixtures: readonly Fixture[], odds: readonly OddsRow[]): IngestOutput[] {
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const v = result.validation;
  return result.fixtures.map((fp) => {
    const fixture = byId.get(fp.fixtureId)!;
    const quotes = summarizeOdds(odds.filter((o) => o.match_id === fp.fixtureId));
    const value = fp.markets
      .filter((m) => quotes.has(`${m.market}|${m.selection}`))
      .map((m) => {
        const q = quotes.get(`${m.market}|${m.selection}`)!;
        return {
          market: m.market,
          selection: m.selection,
          label: m.label,
          odds: q.best,
          bookmaker: q.bookmaker,
          marketProbability: q.marketProbability,
          modelProbability: m.probability,
          expectedValue: expectedValue(m.probability, q.best),
        };
      });

    const payload = roundDeep({
      reasons: fp.reasons,
      expectedGoals: fp.expectedGoals,
      models: fp.models,
      probabilities: fp.probabilities,
      markets: fp.markets,
      topScores: fp.topScores,
      scoreMatrix: fp.scoreMatrix,
      simulation: fp.simulation,
      uncertainty: fp.uncertainty,
      teams: fp.teams,
      value,
      context: {
        historyMatches: result.quality.kept,
        historyFrom: result.quality.from,
        historyTo: result.quality.to,
        validation: {
          passed: v.passed,
          method: v.method,
          scoredMatches: v.scoredMatches,
          from: v.from,
          to: v.to,
          logLoss: v.ensemble?.logLoss ?? null,
          brier: v.ensemble?.brier ?? null,
          baselineLogLoss: v.baseline?.logLoss ?? null,
          baselineBrier: v.baseline?.brier ?? null,
          temperature: v.temperature,
        },
        parameters: result.parameters,
        settings: {
          simulations: result.settings.simulations,
          halfLifeDays: result.settings.halfLifeDays,
          minTeamMatches: result.settings.minTeamMatches,
        },
      },
    }) as Record<string, unknown>;

    const published = fp.status === "published" && fp.probabilities != null;
    const modelEstimates = published
      ? [
          ...fp.models
            .filter((m) => m.probabilities)
            .flatMap((m) =>
              (["home", "draw", "away"] as const).map((selection, k) => ({
                model: m.id,
                market: "FT_1X2",
                selection,
                probability: r5(m.probabilities![k]),
              })),
            ),
          ...(["home", "draw", "away"] as const).map((selection) => ({
            model: "ensemble",
            market: "FT_1X2",
            selection,
            probability: r5(fp.probabilities![selection]),
          })),
        ]
      : [];

    const predictions = published
      ? fp.markets
          .filter((m) => PREDICTION_MARKETS.includes(m.market))
          .map((m) => {
            const q = quotes.get(`${m.market}|${m.selection}`);
            return {
              market: m.market,
              selection: m.selection,
              probability: r5(m.probability),
              odds_observed: q ? r3(q.best) : null,
              bookmaker: q?.bookmaker ?? null,
              market_probability: q?.marketProbability != null ? r5(q.marketProbability) : null,
              expected_value: q ? r5(expectedValue(m.probability, q.best)) : null,
            };
          })
      : [];

    return {
      match_id: fp.fixtureId,
      status: fp.status,
      reason: fp.reasons.join(" ") || null,
      probabilities: fp.probabilities ? (roundDeep(fp.probabilities) as IngestOutput["probabilities"]) : null,
      uncertainty_level: fp.uncertainty?.level ?? null,
      data_quality: fixture?.dataQuality ?? null,
      payload,
      model_estimates: modelEstimates,
      predictions,
      consensus: published
        ? (roundDeep({
            source: "germysoft-stats",
            models: fp.models.filter((m) => m.weight > 0).map((m) => ({ id: m.id, weight: m.weight, probabilities: m.probabilities })),
            temperature: v.temperature,
            uncertainty: fp.uncertainty?.level,
          }) as Record<string, unknown>)
        : {},
      inputs_snapshot: published
        ? (roundDeep({
            historyMatches: result.quality.kept,
            teamMatches: { home: fp.teams.home.matches, away: fp.teams.away.matches },
            expectedGoals: fp.expectedGoals,
            validationLogLoss: v.ensemble?.logLoss ?? null,
            baselineLogLoss: v.baseline?.logLoss ?? null,
            settings: {
              halfLifeDays: result.settings.halfLifeDays,
              priorMatches: result.settings.priorMatches,
              simulations: result.settings.simulations,
            },
          }) as Record<string, unknown>)
        : {},
    };
  });
}

/** Statut global d'une exécution, selon ce qui a pu être publié. */
export function runStatus(result: EngineResult): "success" | "partial" | "skipped" {
  if (!result.quality.kept && !result.fixtures.length) return "skipped";
  if (!result.validation.passed) return "partial";
  return result.fixtures.every((f) => f.status === "published") ? "success" : "partial";
}
