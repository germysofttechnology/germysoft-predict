/**
 * Pipeline du moteur statistique GermySoft.
 *
 *   1. contrôle qualité de l'historique
 *   2. calcul des indicateurs (Elo, forme) sans information future
 *   3. validation chronologique de chaque modèle (fenêtres glissantes)
 *   4. pondération de l'ensemble et calibration, évaluées en validation croisée
 *   5. réentraînement sur tout l'historique
 *   6. probabilités par rencontre, marchés, scénarios Monte-Carlo
 *   7. niveau d'incertitude et motifs de non-publication
 *
 * Une rencontre n'est publiée que si le moteur a été validé (il fait mieux
 * que la référence « fréquences de base » hors échantillon) et si chaque
 * équipe a assez de matchs dans l'historique.
 */
import { scoreMatrix } from "./dixonColes.ts";
import { computeIndicators, type Indicators } from "./indicators.ts";
import { compactMatrix, deriveMarkets, reshapeTo1X2, topScores } from "./markets.ts";
import { brier3, clamp, hashSeed, logLoss3, mean, normalize3, type Outcome, outcomeOf, type P3, round } from "./math.ts";
import { simulateMatch } from "./montecarlo.ts";
import { expectedGoals, strengthOf } from "./ratings.ts";
import { BUILT_IN_MODELS, type FittedModel, fitShared, type ModelDefinition, type SharedFit } from "./registry.ts";
import {
  type DataQualityReport,
  ENGINE_VERSION,
  type EngineParameters,
  type EngineResult,
  type EngineSettings,
  type Fixture,
  type FixturePrediction,
  type HistoricalMatch,
  type ModelPrediction,
  resolveSettings,
  type UncertaintyAssessment,
  type ValidationReport,
} from "./types.ts";

export interface EngineInput {
  history: readonly HistoricalMatch[];
  fixtures: readonly Fixture[];
  settings?: Partial<Record<keyof EngineSettings, unknown>> | null;
  now?: number;
  /** Modèles additionnels (pré-entraînés) à évaluer avec les modèles intégrés. */
  extraModels?: readonly ModelDefinition[];
}

const clock = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
const isoOrNull = (ms: number | undefined) => (ms != null && Number.isFinite(ms) ? new Date(ms).toISOString() : null);

// ─── 1. Contrôle qualité ────────────────────────────────────────────

export function cleanHistory(history: readonly HistoricalMatch[], now: number): { clean: HistoricalMatch[]; report: DataQualityReport } {
  const rejected: Record<string, number> = {};
  const reject = (reason: string) => (rejected[reason] = (rejected[reason] ?? 0) + 1);
  const seen = new Set<string>();
  const clean: HistoricalMatch[] = [];
  for (const m of history) {
    if (!m || seen.has(m.id)) {
      reject("doublon");
      continue;
    }
    seen.add(m.id);
    if (!Number.isFinite(m.kickoff)) reject("date invalide");
    else if (m.kickoff >= now) reject("match pas encore joué");
    else if (!m.home || !m.away || m.home === m.away) reject("équipes invalides");
    else if (![m.homeGoals, m.awayGoals].every((g) => Number.isInteger(g) && g >= 0 && g <= 20)) reject("score manquant ou invalide");
    else clean.push(m);
  }
  clean.sort((a, b) => a.kickoff - b.kickoff || a.id.localeCompare(b.id));
  const teams = new Set(clean.flatMap((m) => [m.home, m.away]));
  return {
    clean,
    report: {
      received: history.length,
      kept: clean.length,
      rejected,
      teams: teams.size,
      from: isoOrNull(clean[0]?.kickoff),
      to: isoOrNull(clean.at(-1)?.kickoff),
    },
  };
}

// ─── Ensemble et calibration ────────────────────────────────────────

export function applyTemperature(p: readonly number[], temperature: number): P3 {
  return normalize3(p.map((v) => Math.max(v, 1e-12) ** (1 / temperature)));
}

function mix(preds: readonly P3[], weights: readonly number[]): P3 {
  const out = [0, 0, 0];
  let s = 0;
  preds.forEach((p, m) => {
    s += weights[m];
    for (let k = 0; k < 3; k++) out[k] += weights[m] * p[k];
  });
  return normalize3(s > 0 ? out : [1, 1, 1]);
}

/** Poids de mélange minimisant la log loss (gradient exponentié sur le simplexe), rétrécis vers l'uniforme. */
export function fitWeights(preds: readonly (readonly P3[])[], outcomes: readonly Outcome[]): number[] {
  const M = preds.length;
  if (M === 1) return [1];
  let w = new Array<number>(M).fill(1 / M);
  const n = outcomes.length;
  for (let it = 0; it < 400; it++) {
    const grad = new Array<number>(M).fill(0);
    for (let i = 0; i < n; i++) {
      const o = outcomes[i];
      let pe = 0;
      for (let m = 0; m < M; m++) pe += w[m] * preds[m][i][o];
      for (let m = 0; m < M; m++) grad[m] -= preds[m][i][o] / Math.max(pe, 1e-12);
    }
    const next = w.map((v, m) => v * Math.exp((-0.5 * grad[m]) / n));
    const s = next.reduce((a, b) => a + b, 0);
    w = next.map((v) => v / s);
  }
  return w.map((v) => 0.85 * v + 0.15 / M);
}

export function fitTemperature(preds: readonly P3[], outcomes: readonly Outcome[]): number {
  let best = 1;
  let bestLL = Infinity;
  for (let t = 0.7; t <= 1.5001; t += 0.01) {
    let ll = 0;
    for (let i = 0; i < preds.length; i++) ll += logLoss3(applyTemperature(preds[i], t), outcomes[i]);
    if (ll < bestLL) {
      bestLL = ll;
      best = t;
    }
  }
  return round(best, 2);
}

const score = (preds: readonly P3[], outcomes: readonly Outcome[]) => ({
  logLoss: mean(preds.map((p, i) => logLoss3(p, outcomes[i]))),
  brier: mean(preds.map((p, i) => brier3(p, outcomes[i]))),
});

// ─── Entraînement à une date ────────────────────────────────────────

interface FittedAt {
  shared: SharedFit;
  models: (FittedModel | null)[];
  baseline: P3;
}

function fitAt(
  history: readonly HistoricalMatch[],
  ind: Indicators,
  end: number,
  asOf: number,
  settings: EngineSettings,
  models: readonly ModelDefinition[],
): FittedAt {
  const train = history.slice(0, end);
  const ctx = { history: train, samples: ind.samples.slice(0, end), asOf, settings };
  const shared = fitShared(ctx);
  const freq = [1, 1, 1];
  for (const m of train) freq[outcomeOf(m.homeGoals, m.awayGoals)]++;
  return { shared, models: models.map((def) => def.fit(ctx, shared)), baseline: normalize3(freq) };
}

/** Premier index dont le coup d'envoi est ≥ t (historique trié). */
function firstAtOrAfter(history: readonly HistoricalMatch[], t: number): number {
  let lo = 0;
  let hi = history.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (history[mid].kickoff < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ─── 3–4. Validation ────────────────────────────────────────────────

interface ValidationOutcome {
  report: ValidationReport;
  /** Indices (dans `models`) admis dans l'ensemble, avec leurs poids finaux ; -1 = fréquences de base. */
  ensemble: { index: number; weight: number }[];
  temperature: number;
}

function validate(
  clean: readonly HistoricalMatch[],
  ind: Indicators,
  settings: EngineSettings,
  models: readonly ModelDefinition[],
): ValidationOutcome {
  const n = clean.length;
  const nVal = Math.max(settings.minValidationMatches, Math.round(n * settings.validationShare));
  const empty = (reason: string): ValidationOutcome => ({
    report: {
      available: false,
      reason,
      passed: false,
      method: "Validation chronologique par fenêtres glissantes",
      trainingMatches: Math.max(0, n - nVal),
      validationMatches: 0,
      scoredMatches: 0,
      blocks: 0,
      from: null,
      to: null,
      baseline: null,
      models: [],
      ensemble: null,
      temperature: 1,
      baselineWeight: 0,
      reliability: [],
    },
    ensemble: [],
    temperature: 1,
  });
  if (n - nVal < settings.minTrainingMatches) {
    return empty(
      `Historique insuffisant pour valider le moteur : ${n} match${n > 1 ? "s" : ""} terminé${n > 1 ? "s" : ""} sur ${settings.minTrainingMatches + settings.minValidationMatches} nécessaires.`,
    );
  }

  const cut = n - nVal;
  const blocks = clamp(Math.round(nVal / 50), 1, 5);
  const size = Math.ceil(nVal / blocks);
  const preds: (P3 | null)[][] = models.map(() => new Array<P3 | null>(n).fill(null));
  const base: (P3 | null)[] = new Array<P3 | null>(n).fill(null);
  const scored: number[] = [];

  for (let b = 0; b < blocks; b++) {
    const s = cut + b * size;
    const e = Math.min(n, s + size);
    if (s >= e) break;
    const asOf = clean[s].kickoff;
    const fitted = fitAt(clean, ind, firstAtOrAfter(clean, asOf), asOf, settings, models);
    for (let i = s; i < e; i++) {
      const sample = ind.samples[i];
      if (sample.homeCount < settings.minTeamMatches || sample.awayCount < settings.minTeamMatches) continue;
      scored.push(i);
      base[i] = fitted.baseline;
      const target = { home: clean[i].home, away: clean[i].away, sample };
      fitted.models.forEach((fm, m) => (preds[m][i] = fm ? fm.predict(target) : null));
    }
  }

  if (scored.length < 40) return empty(`Trop peu de matchs évaluables en validation (${scored.length}) : il en faut au moins 40.`);

  const outcomes = scored.map((i) => outcomeOf(clean[i].homeGoals, clean[i].awayGoals));
  const baseline = score(
    scored.map((i) => base[i]!),
    outcomes,
  );
  const available = models.map((_, m) => scored.every((i) => preds[m][i] != null));
  const modelScores = models.map((_, m) =>
    available[m]
      ? score(
          scored.map((i) => preds[m][i]!),
          outcomes,
        )
      : null,
  );
  const eligible = modelScores.map((sc) => sc != null && sc.logLoss < baseline.logLoss);
  const eligibleIdx = models.map((_, m) => m).filter((m) => eligible[m]);

  const report: ValidationReport = {
    available: true,
    passed: false,
    method: `Validation chronologique : ${blocks} fenêtre${blocks > 1 ? "s" : ""} glissante${blocks > 1 ? "s" : ""}, réentraînement avant chaque fenêtre`,
    trainingMatches: cut,
    validationMatches: n - cut,
    scoredMatches: scored.length,
    blocks,
    from: isoOrNull(clean[cut].kickoff),
    to: isoOrNull(clean[n - 1].kickoff),
    baseline,
    models: models.map((def, m) => ({
      id: def.id,
      label: def.label,
      logLoss: modelScores[m]?.logLoss ?? NaN,
      brier: modelScores[m]?.brier ?? NaN,
      n: modelScores[m] ? scored.length : 0,
      eligible: eligible[m],
      weight: 0,
    })),
    ensemble: null,
    temperature: 1,
    baselineWeight: 0,
    reliability: [],
  };

  if (!eligibleIdx.length) {
    report.reason = "Aucun modèle ne fait mieux que les fréquences de base sur la période de validation.";
    return { report, ensemble: [], temperature: 1 };
  }

  // Validation croisée des poids et de la température sur deux moitiés chronologiques
  // Les fréquences de base font partie du mélange : l'ensemble peut ainsi se rapprocher
  // de la référence quand le signal est faible, au lieu de surréagir.
  const members = [...eligibleIdx, -1];
  const P = members.map((m) => scored.map((i) => (m === -1 ? base[i]! : preds[m][i]!)));
  const half = Math.floor(scored.length / 2);
  const crossPreds: P3[] = new Array<P3>(scored.length);
  for (const [fitFrom, fitTo, evalFrom, evalTo] of [
    [0, half, half, scored.length],
    [half, scored.length, 0, half],
  ]) {
    const w = fitWeights(
      P.map((p) => p.slice(fitFrom, fitTo)),
      outcomes.slice(fitFrom, fitTo),
    );
    const t = fitTemperature(
      outcomes.slice(fitFrom, fitTo).map((_, k) =>
        mix(
          P.map((p) => p[fitFrom + k]),
          w,
        ),
      ),
      outcomes.slice(fitFrom, fitTo),
    );
    for (let k = evalFrom; k < evalTo; k++)
      crossPreds[k] = applyTemperature(
        mix(
          P.map((p) => p[k]),
          w,
        ),
        t,
      );
  }
  const ensembleScore = score(crossPreds, outcomes);
  const weights = fitWeights(P, outcomes);
  const temperature = fitTemperature(
    outcomes.map((_, k) =>
      mix(
        P.map((p) => p[k]),
        weights,
      ),
    ),
    outcomes,
  );

  // Fiabilité : probabilité annoncée vs fréquence observée, par tranches de 10 points
  const bins = Array.from({ length: 10 }, () => ({ p: 0, o: 0, n: 0 }));
  crossPreds.forEach((p, i) =>
    p.forEach((v, k) => {
      const b = Math.min(9, Math.floor(v * 10));
      bins[b].p += v;
      bins[b].o += outcomes[i] === k ? 1 : 0;
      bins[b].n++;
    }),
  );
  report.reliability = bins
    .map((b, i) => ({ bin: `${i * 10}–${i * 10 + 10} %`, predicted: b.n ? b.p / b.n : 0, observed: b.n ? b.o / b.n : 0, n: b.n }))
    .filter((b) => b.n > 0);

  report.ensemble = ensembleScore;
  report.temperature = temperature;
  report.passed = ensembleScore.logLoss < baseline.logLoss;
  if (!report.passed) report.reason = "L'ensemble ne fait pas mieux que les fréquences de base en validation croisée.";
  members.forEach((m, k) => {
    if (m === -1) report.baselineWeight = weights[k];
    else report.models[m].weight = weights[k];
  });

  return { report, ensemble: members.map((m, k) => ({ index: m, weight: weights[k] })), temperature };
}

// ─── 7. Incertitude ─────────────────────────────────────────────────

export function assessUncertainty(input: {
  modelProbabilities: P3[];
  credible: { home: [number, number]; away: [number, number] } | null;
  homeName: string;
  awayName: string;
  homeMatches: number;
  awayMatches: number;
  dataQuality: number | null;
}): UncertaintyAssessment {
  const reasons: string[] = [];
  const spreadOf = (k: number) => {
    const v = input.modelProbabilities.map((p) => p[k]);
    return v.length > 1 ? Math.max(...v) - Math.min(...v) : 0;
  };
  const modelSpread = Math.max(spreadOf(0), spreadOf(2));
  const credibleWidth = input.credible
    ? Math.max(input.credible.home[1] - input.credible.home[0], input.credible.away[1] - input.credible.away[0])
    : 0;
  const minMatches = Math.min(input.homeMatches, input.awayMatches);
  let points = 0;

  if (minMatches < 10) points += 2;
  else if (minMatches < 20) points += 1;
  if (minMatches < 20) {
    const who = input.homeMatches <= input.awayMatches ? input.homeName : input.awayName;
    reasons.push(`Historique limité : ${minMatches} matchs pour ${who}.`);
  }
  if (modelSpread >= 0.12) points += 2;
  else if (modelSpread >= 0.06) points += 1;
  if (modelSpread >= 0.06) reasons.push(`Les modèles divergent de ${Math.round(modelSpread * 100)} points sur l'issue principale.`);
  if (credibleWidth >= 0.25) points += 2;
  else if (credibleWidth >= 0.15) points += 1;
  if (credibleWidth >= 0.15)
    reasons.push(`Forces des équipes encore imprécises (intervalle à 90 % large de ${Math.round(credibleWidth * 100)} points).`);
  if (input.dataQuality != null) {
    if (input.dataQuality < 40) points += 2;
    else if (input.dataQuality < 60) points += 1;
    if (input.dataQuality < 60) reasons.push(`Données incomplètes pour cette rencontre (qualité ${input.dataQuality}/100).`);
  }

  return {
    level: points <= 1 ? "faible" : points <= 3 ? "modérée" : "élevée",
    modelSpread,
    credibleWidth,
    homeMatches: input.homeMatches,
    awayMatches: input.awayMatches,
    dataQuality: input.dataQuality,
    reasons,
  };
}

// ─── Point d'entrée ─────────────────────────────────────────────────

export function runEngine(input: EngineInput): EngineResult {
  const t0 = clock();
  const timings: Record<string, number> = {};
  const lap = (name: string, start: number) => (timings[name] = Math.round(clock() - start));
  const now = input.now ?? Date.now();
  const settings = resolveSettings(input.settings);
  const models = [...BUILT_IN_MODELS, ...(input.extraModels ?? [])].filter((m) => !settings.disabledModels.includes(m.id));

  let t = clock();
  const { clean, report: quality } = cleanHistory(input.history, now);
  const fixtures = input.fixtures.filter((f) => f.kickoff > now && f.home !== f.away);
  const ind = computeIndicators(clean, fixtures);
  lap("qualité_indicateurs", t);

  t = clock();
  const validation = validate(clean, ind, settings, models);
  lap("validation", t);

  t = clock();
  const final = clean.length ? fitAt(clean, ind, clean.length, now, settings, models) : null;
  lap("entraînement_final", t);

  // Poids finaux, renormalisés si un modèle admis n'a pas pu être réentraîné
  const members = final ? validation.ensemble.filter((e) => e.index === -1 || final.models[e.index] != null) : [];
  const weightSum = members.reduce((s, e) => s + e.weight, 0);

  let parameters: EngineParameters | null = null;
  if (final) {
    const elo = final.models[models.findIndex((m) => m.id === "elo-logistic")]?.parameters;
    const gb = final.models[models.findIndex((m) => m.id === "gradient-boosting")]?.parameters;
    parameters = {
      homeAdvantage: final.shared.ratings.homeAdvantage,
      baseGoals: { home: final.shared.ratings.base * final.shared.ratings.homeAdvantage, away: final.shared.ratings.base },
      rho: final.shared.rho.rho,
      elo: { k: ind.elo.k, homeAdvantage: ind.elo.homeAdvantage },
      logistic: elo ? { beta: elo.beta as number[], thresholds: elo.thresholds as [number, number] } : null,
      boosting: gb ? { rounds: gb.rounds as number, features: gb.features as string[] } : null,
    };
  }

  t = clock();
  const predictions: FixturePrediction[] = fixtures.map((f) => {
    const sample = ind.fixtures.get(f.id)!;
    const ratings = final?.shared.ratings;
    const hs = ratings ? strengthOf(ratings, f.home) : null;
    const as = ratings ? strengthOf(ratings, f.away) : null;
    const teamState = (name: string) => ind.teams.get(name);
    const teams = {
      home: { matches: sample.homeCount, elo: teamState(f.home)?.elo ?? ind.elo.initial, attack: hs?.attack ?? 1, defence: hs?.defence ?? 1 },
      away: { matches: sample.awayCount, elo: teamState(f.away)?.elo ?? ind.elo.initial, attack: as?.attack ?? 1, defence: as?.defence ?? 1 },
    };
    const reasons: string[] = [];
    if (!validation.report.passed) reasons.push(validation.report.reason ?? "Moteur non validé.");
    const homeName = f.homeName ?? f.home;
    const awayName = f.awayName ?? f.away;
    for (const [name, count] of [
      [homeName, sample.homeCount],
      [awayName, sample.awayCount],
    ] as const) {
      if (count < settings.minTeamMatches)
        reasons.push(`Historique insuffisant pour ${name} : ${count} match${count > 1 ? "s" : ""} (minimum ${settings.minTeamMatches}).`);
    }
    const insufficient = sample.homeCount < settings.minTeamMatches || sample.awayCount < settings.minTeamMatches;
    const blank: FixturePrediction = {
      fixtureId: f.id,
      status: insufficient ? "insufficient_data" : "not_validated",
      reasons,
      expectedGoals: null,
      models: models.map((m) => ({ id: m.id, label: m.label, probabilities: null, weight: 0 })),
      probabilities: null,
      markets: [],
      topScores: [],
      scoreMatrix: null,
      simulation: null,
      uncertainty: null,
      teams,
    };
    if (!final || !ratings || !hs || !as || insufficient || !validation.report.passed || !members.length) return blank;

    const target = { home: f.home, away: f.away, sample };
    const modelPreds: ModelPrediction[] = models.map((m, idx) => {
      const p = final.models[idx]?.predict(target) ?? null;
      const member = members.find((e) => e.index === idx);
      return {
        id: m.id,
        label: m.label,
        probabilities: p,
        weight: member ? member.weight / weightSum : 0,
        note: p == null ? "Données insuffisantes pour ce modèle." : member ? undefined : "Non retenu : ne bat pas la référence en validation.",
      };
    });
    const baselineMember = members.find((e) => e.index === -1);
    if (baselineMember) {
      modelPreds.push({
        id: "baseline",
        label: "Fréquences de base",
        probabilities: final.baseline,
        weight: baselineMember.weight / weightSum,
        note: "Référence : répartition historique des résultats, mêlée à l'ensemble pour éviter les excès de confiance.",
      });
    }
    const ensemble = mix(
      members.map((e) => (e.index === -1 ? final.baseline : modelPreds[e.index].probabilities!)),
      members.map((e) => e.weight),
    );
    const calibrated = applyTemperature(ensemble, validation.temperature);
    const xg = expectedGoals(ratings, f.home, f.away);
    const matrix = reshapeTo1X2(scoreMatrix(xg.home, xg.away, final.shared.rho.rho, 10), calibrated);
    const simulation = simulateMatch({
      base: ratings.base,
      homeAdvantage: ratings.homeAdvantage,
      rho: final.shared.rho.rho,
      home: hs,
      away: as,
      iterations: settings.simulations,
      seed: (settings.seed ^ hashSeed(f.id)) >>> 0,
    });
    const uncertainty = assessUncertainty({
      modelProbabilities: modelPreds.filter((m) => m.id !== "baseline" && m.probabilities && m.weight > 0).map((m) => m.probabilities!),
      credible: simulation.credible,
      homeName,
      awayName,
      homeMatches: sample.homeCount,
      awayMatches: sample.awayCount,
      dataQuality: f.dataQuality ?? null,
    });

    return {
      fixtureId: f.id,
      status: "published",
      reasons: [],
      expectedGoals: xg,
      models: modelPreds,
      probabilities: { home: calibrated[0], draw: calibrated[1], away: calibrated[2] },
      markets: deriveMarkets(matrix),
      topScores: topScores(matrix, 8),
      scoreMatrix: compactMatrix(matrix, 6),
      simulation,
      uncertainty,
      teams,
    };
  });
  lap("prédictions_simulations", t);
  timings.total = Math.round(clock() - t0);

  return {
    engineVersion: ENGINE_VERSION,
    generatedAt: new Date(now).toISOString(),
    settings,
    quality,
    validation: validation.report,
    parameters,
    fixtures: predictions,
    timings,
  };
}
