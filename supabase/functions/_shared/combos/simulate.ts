/**
 * Simulation Monte-Carlo d'une combinaison.
 *
 * Chaque tirage choisit un score final par rencontre selon la matrice du
 * moteur (ou d'un scénario hypothétique), puis vérifie chaque sélection.
 * La fréquence obtenue est une estimation bruitée de la probabilité du
 * modèle : elle n'est ni un résultat réel ni une garantie. L'intervalle de
 * Wilson à 95 % indique l'erreur due au nombre de tirages.
 */
import { hashSeed, mulberry32 } from "../engine/math.ts";
import { evaluate, type Combination } from "./combination.ts";
import { expectedGoalsOf, type MatchModel, tiltMatrix } from "./model.ts";
import { legKey, type LegSpec, predicateFor } from "./selections.ts";

export const SIMULATION_ITERATIONS = [10_000, 50_000, 100_000] as const;
export const SIMULATION_LIMITS = { min: 1_000, max: 100_000 };

export interface ScenarioAdjustment {
  matchId: string;
  /** Multiplicateur des buts attendus de l'équipe à domicile (0,5 à 1,5) */
  home: number;
  away: number;
}

export interface SimulationRequest {
  legs: LegSpec[];
  iterations: number;
  seed?: number | null;
  scenario?: ScenarioAdjustment[] | null;
}

export interface SimulationResult {
  iterations: number;
  seed: number;
  hits: number;
  frequency: number;
  ci95: [number, number];
  /** Probabilité exacte du modèle utilisé (scénario compris) */
  exactProbability: number;
  /** Probabilité exacte du modèle publié, sans scénario */
  baselineProbability: number;
  withinCi: boolean;
  legs: { key: string; label: string; matchLabel: string; frequency: number; exact: number }[];
  /** Distribution du nombre de sélections gagnantes (indice = nombre) */
  winningLegs: number[];
  scenario: {
    matchId: string;
    matchLabel: string;
    home: number;
    away: number;
    expectedGoals: { home: number; away: number };
    baseline: { home: number; away: number };
  }[];
  isScenario: boolean;
  combination: Combination;
}

export type SimulationOutcome = { ok: true; result: SimulationResult } | { ok: false; error: string };

/** Intervalle de score de Wilson (95 %) pour une proportion. */
export function wilson(hits: number, n: number, z = 1.959964): [number, number] {
  if (n <= 0) return [0, 1];
  const p = hits / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

const clampFactor = (x: number) => (Number.isFinite(x) ? Math.min(1.5, Math.max(0.5, x)) : 1);

/** Applique un scénario hypothétique : nouvelles matrices pour les rencontres concernées. */
export function applyScenario(
  models: ReadonlyMap<string, MatchModel>,
  scenario: readonly ScenarioAdjustment[] | null | undefined,
): Map<string, MatchModel> {
  const out = new Map(models);
  for (const s of scenario ?? []) {
    const m = models.get(s.matchId);
    const home = clampFactor(s.home);
    const away = clampFactor(s.away);
    if (!m || (home === 1 && away === 1)) continue;
    out.set(s.matchId, { ...m, cells: tiltMatrix(m.cells, home, away), quotes: m.quotes });
  }
  return out;
}

interface Sampler {
  scores: [number, number][];
  cumulative: Float64Array;
}

function samplerOf(cells: readonly number[][]): Sampler {
  const scores: [number, number][] = [];
  const weights: number[] = [];
  cells.forEach((row, h) =>
    row.forEach((p, a) => {
      if (p > 0) {
        scores.push([h, a]);
        weights.push(p);
      }
    }),
  );
  const cumulative = new Float64Array(weights.length);
  let acc = 0;
  weights.forEach((w, i) => (cumulative[i] = acc += w));
  for (let i = 0; i < cumulative.length; i++) cumulative[i] /= acc;
  return { scores, cumulative };
}

function draw(s: Sampler, u: number): [number, number] {
  let lo = 0;
  let hi = s.cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s.cumulative[mid] < u) lo = mid + 1;
    else hi = mid;
  }
  return s.scores[lo];
}

export function simulate(models: ReadonlyMap<string, MatchModel>, req: SimulationRequest): SimulationOutcome {
  const iterations = Math.round(req.iterations);
  if (!Number.isFinite(iterations) || iterations < SIMULATION_LIMITS.min || iterations > SIMULATION_LIMITS.max) {
    return { ok: false, error: `Le nombre de tirages doit être compris entre ${SIMULATION_LIMITS.min} et ${SIMULATION_LIMITS.max}.` };
  }
  const baseline = evaluate(models, req.legs);
  if (!baseline.ok) return baseline;
  const scenario = (req.scenario ?? []).filter((s) => models.has(s.matchId) && req.legs.some((l) => l.matchId === s.matchId));
  const used = applyScenario(models, scenario);
  const isScenario = scenario.some((s) => clampFactor(s.home) !== 1 || clampFactor(s.away) !== 1);
  const evaluated = isScenario ? evaluate(used, req.legs) : baseline;
  if (!evaluated.ok) return evaluated;
  const combination = evaluated.combination;

  const seed = req.seed != null && Number.isFinite(req.seed) ? req.seed >>> 0 : hashSeed(`${req.legs.map(legKey).sort().join(",")}#${iterations}`);
  const rng = mulberry32(seed);
  const matchIds = [...new Set(req.legs.map((l) => l.matchId))];
  const samplers = matchIds.map((id) => samplerOf(used.get(id)!.cells));
  const legMatch = req.legs.map((l) => matchIds.indexOf(l.matchId));
  const preds = req.legs.map((l) => predicateFor(l.market, l.selection)!);
  const legHits = new Array<number>(req.legs.length).fill(0);
  const winningLegs = new Array<number>(req.legs.length + 1).fill(0);
  const drawn: [number, number][] = new Array(matchIds.length);
  let hits = 0;

  for (let it = 0; it < iterations; it++) {
    for (let m = 0; m < samplers.length; m++) drawn[m] = draw(samplers[m], rng());
    let won = 0;
    for (let i = 0; i < preds.length; i++) {
      const [h, a] = drawn[legMatch[i]];
      if (preds[i](h, a)) {
        legHits[i]++;
        won++;
      }
    }
    winningLegs[won]++;
    if (won === preds.length) hits++;
  }

  const frequency = hits / iterations;
  const ci95 = wilson(hits, iterations);
  return {
    ok: true,
    result: {
      iterations,
      seed,
      hits,
      frequency,
      ci95,
      exactProbability: combination.probability,
      baselineProbability: baseline.combination.probability,
      withinCi: combination.probability >= ci95[0] && combination.probability <= ci95[1],
      legs: combination.legs.map((l, i) => ({
        key: legKey(l.spec),
        label: l.label,
        matchLabel: l.matchLabel,
        frequency: legHits[i] / iterations,
        exact: l.probability,
      })),
      winningLegs,
      scenario: scenario
        .filter((s) => clampFactor(s.home) !== 1 || clampFactor(s.away) !== 1)
        .map((s) => {
          const m = models.get(s.matchId)!;
          return {
            matchId: s.matchId,
            matchLabel: `${m.home} – ${m.away}`,
            home: clampFactor(s.home),
            away: clampFactor(s.away),
            expectedGoals: expectedGoalsOf(used.get(s.matchId)!.cells),
            baseline: expectedGoalsOf(m.cells),
          };
        }),
      isScenario,
      combination,
    },
  };
}
