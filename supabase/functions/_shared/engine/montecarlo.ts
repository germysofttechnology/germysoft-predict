/**
 * Simulation Monte-Carlo d'une rencontre.
 *
 * Chaque tirage :
 *   1. tire les forces des deux équipes dans leurs lois a posteriori Gamma
 *      (incertitude sur les paramètres, pas seulement sur le score) ;
 *   2. tire un score selon Poisson corrigé par Dixon-Coles (rejet).
 * Les fréquences obtenues décrivent ce que le modèle juge plausible : elles
 * ne sont ni des certitudes ni des probabilités garanties. Leur erreur
 * standard Monte-Carlo est publiée avec elles.
 */
import { scoreMatrix, tau } from "./dixonColes.ts";
import { oneXTwo } from "./markets.ts";
import { mulberry32, quantileSorted, type Rng, sampleGamma, samplePoisson } from "./math.ts";
import type { TeamStrength } from "./ratings.ts";
import type { ScoreProbability, SimulationSummary } from "./types.ts";

export interface SimulationInput {
  base: number;
  homeAdvantage: number;
  rho: number;
  home: TeamStrength;
  away: TeamStrength;
  iterations: number;
  seed: number;
  parameterDraws?: number;
}

function drawLambdas(rng: Rng, input: SimulationInput): [number, number] {
  const ha = sampleGamma(rng, input.home.attackShape, input.home.attackRate);
  const hd = sampleGamma(rng, input.home.defenceShape, input.home.defenceRate);
  const aa = sampleGamma(rng, input.away.attackShape, input.away.attackRate);
  const ad = sampleGamma(rng, input.away.defenceShape, input.away.defenceRate);
  return [input.base * input.homeAdvantage * ha * ad, input.base * aa * hd];
}

function sampleScore(rng: Rng, lh: number, la: number, rho: number): [number, number] {
  // Majorant des facteurs τ pour l'échantillonnage par rejet
  const tmax = Math.max(1, 1 - lh * la * rho, 1 + lh * rho, 1 + la * rho, 1 - rho);
  for (let guard = 0; guard < 1000; guard++) {
    const x = samplePoisson(rng, lh);
    const y = samplePoisson(rng, la);
    // Acceptation proportionnelle à τ pour toutes les cases (τ = 1 hors 0-0, 0-1, 1-0, 1-1)
    if (rng() * tmax <= Math.max(0, tau(x, y, lh, la, rho))) return [x, y];
  }
  return [samplePoisson(rng, lh), samplePoisson(rng, la)];
}

const interval = (values: number[]): [number, number] => {
  const s = [...values].sort((a, b) => a - b);
  return [quantileSorted(s, 0.05), quantileSorted(s, 0.95)];
};

export function simulateMatch(input: SimulationInput): SimulationSummary {
  const rng = mulberry32(input.seed);
  const N = input.iterations;
  let home = 0;
  let draw = 0;
  let away = 0;
  let btts = 0;
  const totals = new Array<number>(8).fill(0);
  const overCounts = [0, 0, 0, 0, 0];
  const scores = new Map<number, number>();

  for (let s = 0; s < N; s++) {
    const [lh, la] = drawLambdas(rng, input);
    const [x, y] = sampleScore(rng, lh, la, input.rho);
    if (x > y) home++;
    else if (x === y) draw++;
    else away++;
    if (x > 0 && y > 0) btts++;
    const t = x + y;
    totals[Math.min(7, t)]++;
    for (let l = 0; l < 5; l++) if (t > l) overCounts[l]++;
    const key = Math.min(x, 15) * 16 + Math.min(y, 15);
    scores.set(key, (scores.get(key) ?? 0) + 1);
  }

  // Incertitude des probabilités : loi exacte du score pour un échantillon de jeux de paramètres
  const draws = input.parameterDraws ?? 400;
  const pr = mulberry32(input.seed ^ 0x9e3779b9);
  const ph: number[] = [];
  const pd: number[] = [];
  const pa: number[] = [];
  const po: number[] = [];
  const pb: number[] = [];
  const lhs: number[] = [];
  const las: number[] = [];
  for (let s = 0; s < draws; s++) {
    const [lh, la] = drawLambdas(pr, input);
    const m = scoreMatrix(lh, la, input.rho, 10);
    const [h, d, a] = oneXTwo(m);
    let under = 0;
    let bothScore = 0;
    m.forEach((row, i) =>
      row.forEach((p, j) => {
        if (i + j <= 2) under += p;
        if (i > 0 && j > 0) bothScore += p;
      }),
    );
    ph.push(h);
    pd.push(d);
    pa.push(a);
    po.push(1 - under);
    pb.push(bothScore);
    lhs.push(lh);
    las.push(la);
  }

  const se = (p: number) => Math.sqrt((p * (1 - p)) / N);
  const top: ScoreProbability[] = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([key, count]) => ({ home: Math.floor(key / 16), away: key % 16, p: count / N }));

  const over: Record<string, number> = {};
  [0.5, 1.5, 2.5, 3.5, 4.5].forEach((l, i) => (over[l.toFixed(1)] = overCounts[i] / N));

  return {
    iterations: N,
    seed: input.seed,
    outcomes: { home: home / N, draw: draw / N, away: away / N },
    standardError: { home: se(home / N), draw: se(draw / N), away: se(away / N) },
    over,
    btts: btts / N,
    totalGoals: totals.map((c) => c / N),
    topScores: top,
    credible: { home: interval(ph), draw: interval(pd), away: interval(pa), over25: interval(po), btts: interval(pb) },
    expectedGoals: { home: interval(lhs), away: interval(las) },
    parameterDraws: draws,
  };
}
