/**
 * Régression logistique ordinale (cotes proportionnelles) pour le 1X2.
 *
 * Les issues sont ordonnées extérieur < nul < domicile. Avec η = β·x :
 *   P(extérieur)        = σ(θ₁ − η)
 *   P(extérieur ou nul) = σ(θ₂ − η),  θ₂ > θ₁
 * L'ordre impose une cohérence que deux régressions indépendantes n'ont pas :
 * plus l'écart de niveau favorise le domicile, plus P(domicile) augmente et
 * plus P(extérieur) diminue. Estimation par maximum de vraisemblance
 * pénalisée (L2 légère) avec une montée de gradient à pas adaptatif.
 */
import { clamp, type Outcome, type P3, sigmoid } from "./math.ts";

export interface OrdinalModel {
  beta: number[];
  theta1: number;
  theta2: number;
  logLik: number;
  iterations: number;
  n: number;
}

/** Probabilités [domicile, nul, extérieur]. */
export function predictOrdinal(model: OrdinalModel, x: readonly number[]): P3 {
  let eta = 0;
  for (let j = 0; j < model.beta.length; j++) eta += model.beta[j] * x[j];
  const sa = sigmoid(model.theta1 - eta);
  const sb = sigmoid(model.theta2 - eta);
  const away = clamp(sa, 1e-9, 1);
  const draw = clamp(sb - sa, 1e-9, 1);
  const home = clamp(1 - sb, 1e-9, 1);
  const s = home + draw + away;
  return [home / s, draw / s, away / s];
}

export function fitOrdinalLogistic(X: readonly number[][], y: readonly Outcome[], opts: { l2?: number; maxIterations?: number } = {}): OrdinalModel {
  const l2 = opts.l2 ?? 0.01;
  const maxIterations = opts.maxIterations ?? 800;
  const n = X.length;
  const d = n ? X[0].length : 0;
  // Paramètres : [θ₁, log(θ₂ − θ₁), β₁…β_d]
  const freq = [0, 0, 0];
  for (const o of y) freq[o]++;
  const pAway = clamp(freq[2] / Math.max(1, n), 0.05, 0.9);
  const pAwayDraw = clamp((freq[2] + freq[1]) / Math.max(1, n), pAway + 0.05, 0.95);
  const logit = (p: number) => Math.log(p / (1 - p));
  let params = [logit(pAway), Math.log(logit(pAwayDraw) - logit(pAway)), ...new Array<number>(d).fill(0)];

  const evaluate = (p: number[], withGrad: boolean) => {
    const t1 = p[0];
    const gap = Math.exp(p[1]);
    const t2 = t1 + gap;
    let ll = 0;
    const grad = withGrad ? new Array<number>(p.length).fill(0) : null;
    for (let i = 0; i < n; i++) {
      let eta = 0;
      for (let j = 0; j < d; j++) eta += p[2 + j] * X[i][j];
      const sa = sigmoid(t1 - eta);
      const sb = sigmoid(t2 - eta);
      // Issue ordinale : 0 = extérieur, 1 = nul, 2 = domicile
      const o = 2 - y[i];
      let da = 0;
      let db = 0;
      if (o === 0) {
        ll += Math.log(Math.max(sa, 1e-300));
        da = 1 - sa;
      } else if (o === 1) {
        const diff = Math.max(sb - sa, 1e-300);
        ll += Math.log(diff);
        da = (-sa * (1 - sa)) / diff;
        db = (sb * (1 - sb)) / diff;
      } else {
        ll += Math.log(Math.max(1 - sb, 1e-300));
        db = -sb;
      }
      if (grad) {
        grad[0] += da + db;
        grad[1] += db * gap;
        for (let j = 0; j < d; j++) grad[2 + j] -= (da + db) * X[i][j];
      }
    }
    let penalty = 0;
    for (let j = 0; j < d; j++) penalty += p[2 + j] ** 2;
    const objective = ll / Math.max(1, n) - l2 * penalty;
    if (grad) {
      for (let k = 0; k < grad.length; k++) grad[k] /= Math.max(1, n);
      for (let j = 0; j < d; j++) grad[2 + j] -= 2 * l2 * p[2 + j];
    }
    return { objective, ll, grad };
  };

  let current = evaluate(params, true);
  let step = 0.5;
  let iterations = 0;
  for (; iterations < maxIterations; iterations++) {
    const g = current.grad!;
    const candidate = params.map((v, k) => v + step * g[k]);
    const next = evaluate(candidate, true);
    if (next.objective > current.objective) {
      const gain = next.objective - current.objective;
      params = candidate;
      current = next;
      step = Math.min(step * 1.25, 50);
      if (gain < 1e-10) break;
    } else {
      step *= 0.5;
      if (step < 1e-8) break;
    }
  }

  return { theta1: params[0], theta2: params[0] + Math.exp(params[1]), beta: params.slice(2), logLik: current.ll, iterations, n };
}
