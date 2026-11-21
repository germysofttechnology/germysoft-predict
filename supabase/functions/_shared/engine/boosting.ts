/**
 * Gradient boosting multiclasse (softmax) à base de souches de décision.
 *
 * Variante « histogramme » : chaque indicateur est découpé en tranches
 * (quantiles de l'échantillon d'entraînement), ce qui rend l'apprentissage
 * linéaire en nombre de matchs. Le nombre d'itérations est choisi par arrêt
 * précoce sur la fin (chronologique) de l'échantillon d'entraînement, puis le
 * modèle est réentraîné sur l'ensemble avec ce nombre d'itérations.
 */
import { logLoss3, type Outcome, type P3, softmax } from "./math.ts";

interface Stump {
  feature: number;
  /** Seuil : x ≤ threshold → gauche. */
  threshold: number;
  left: number;
  right: number;
}

export interface BoostingModel {
  init: [number, number, number];
  /** Une souche par classe et par itération. */
  rounds: Stump[][];
  learningRate: number;
  validationLogLoss: number | null;
}

export interface BoostingOptions {
  maxRounds?: number;
  learningRate?: number;
  bins?: number;
  lambda?: number;
  minLeaf?: number;
  earlyStoppingShare?: number;
}

function binEdges(X: readonly number[][], feature: number, bins: number): number[] {
  const values = X.map((r) => r[feature]).sort((a, b) => a - b);
  const edges: number[] = [];
  for (let b = 1; b < bins; b++) {
    const v = values[Math.floor((b / bins) * (values.length - 1))];
    if (!edges.length || v > edges[edges.length - 1]) edges.push(v);
  }
  return edges;
}

function binIndex(edges: readonly number[], v: number): number {
  let lo = 0;
  let hi = edges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (v <= edges[mid]) hi = mid;
    else lo = mid + 1;
  }
  return lo; // 0..edges.length
}

function predictRaw(model: BoostingModel, x: readonly number[], upTo = model.rounds.length): number[] {
  const f = [...model.init];
  for (let m = 0; m < upTo; m++) {
    const round = model.rounds[m];
    for (let k = 0; k < 3; k++) {
      const s = round[k];
      if (!s) continue;
      f[k] += model.learningRate * (x[s.feature] <= s.threshold ? s.left : s.right);
    }
  }
  return f;
}

export function predictBoosting(model: BoostingModel, x: readonly number[]): P3 {
  const p = softmax(predictRaw(model, x));
  return [p[0], p[1], p[2]];
}

function train(
  X: readonly number[][],
  y: readonly Outcome[],
  rounds: number,
  opts: Required<BoostingOptions>,
  monitor?: { X: readonly number[][]; y: readonly Outcome[] },
) {
  const n = X.length;
  const d = X[0].length;
  const freq = [1, 1, 1];
  for (const o of y) freq[o]++;
  const total = freq[0] + freq[1] + freq[2];
  const init: [number, number, number] = [Math.log(freq[0] / total), Math.log(freq[1] / total), Math.log(freq[2] / total)];
  const model: BoostingModel = { init, rounds: [], learningRate: opts.learningRate, validationLogLoss: null };

  const edges = Array.from({ length: d }, (_, j) => binEdges(X, j, opts.bins));
  const binned = X.map((r) => r.map((v, j) => binIndex(edges[j], v)));
  const F = X.map(() => [...init]);
  const monitorF = monitor ? monitor.X.map(() => [...init]) : null;
  const history: number[] = [];
  const factor = 2 / 3; // (K − 1) / K pour K = 3 classes

  for (let m = 0; m < rounds; m++) {
    const P = F.map((f) => softmax(f));
    const round: Stump[] = [];
    for (let k = 0; k < 3; k++) {
      let best: { gain: number; stump: Stump } | null = null;
      for (let j = 0; j < d; j++) {
        const nb = edges[j].length + 1;
        const G = new Array<number>(nb).fill(0);
        const H = new Array<number>(nb).fill(0);
        const C = new Array<number>(nb).fill(0);
        for (let i = 0; i < n; i++) {
          const p = P[i][k];
          const r = (y[i] === k ? 1 : 0) - p;
          const b = binned[i][j];
          G[b] += r;
          H[b] += p * (1 - p);
          C[b]++;
        }
        const GT = G.reduce((a, b) => a + b, 0);
        const HT = H.reduce((a, b) => a + b, 0);
        const parent = (GT * GT) / (HT + opts.lambda);
        let GL = 0;
        let HL = 0;
        let CL = 0;
        for (let b = 0; b < nb - 1; b++) {
          GL += G[b];
          HL += H[b];
          CL += C[b];
          const CR = n - CL;
          if (CL < opts.minLeaf || CR < opts.minLeaf) continue;
          const GR = GT - GL;
          const HR = HT - HL;
          const gain = (GL * GL) / (HL + opts.lambda) + (GR * GR) / (HR + opts.lambda) - parent;
          if (!best || gain > best.gain) {
            best = {
              gain,
              stump: { feature: j, threshold: edges[j][b], left: (factor * GL) / (HL + opts.lambda), right: (factor * GR) / (HR + opts.lambda) },
            };
          }
        }
      }
      if (best && best.gain > 1e-9) round.push(best.stump);
      else round.push({ feature: 0, threshold: Infinity, left: 0, right: 0 });
    }
    model.rounds.push(round);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        const s = round[k];
        F[i][k] += opts.learningRate * (X[i][s.feature] <= s.threshold ? s.left : s.right);
      }
    }
    if (monitor && monitorF) {
      let ll = 0;
      for (let i = 0; i < monitor.X.length; i++) {
        for (let k = 0; k < 3; k++) {
          const s = round[k];
          monitorF[i][k] += opts.learningRate * (monitor.X[i][s.feature] <= s.threshold ? s.left : s.right);
        }
        ll += logLoss3(softmax(monitorF[i]), monitor.y[i]);
      }
      history.push(ll / monitor.X.length);
    }
  }
  return { model, history };
}

export function fitBoosting(X: readonly number[][], y: readonly Outcome[], options: BoostingOptions = {}): BoostingModel {
  const opts: Required<BoostingOptions> = {
    maxRounds: options.maxRounds ?? 150,
    learningRate: options.learningRate ?? 0.08,
    bins: options.bins ?? 16,
    lambda: options.lambda ?? 2,
    minLeaf: options.minLeaf ?? 25,
    earlyStoppingShare: options.earlyStoppingShare ?? 0.2,
  };
  const cut = Math.floor(X.length * (1 - opts.earlyStoppingShare));
  let rounds = opts.maxRounds;
  let validationLogLoss: number | null = null;
  if (opts.earlyStoppingShare > 0 && cut >= 100 && X.length - cut >= 40) {
    const { history } = train(X.slice(0, cut), y.slice(0, cut), opts.maxRounds, opts, { X: X.slice(cut), y: y.slice(cut) });
    let bestRound = 0;
    for (let m = 1; m < history.length; m++) if (history[m] < history[bestRound]) bestRound = m;
    rounds = bestRound + 1;
    validationLogLoss = history[bestRound];
  }
  const { model } = train(X, y, rounds, opts);
  model.validationLogLoss = validationLogLoss;
  return model;
}
