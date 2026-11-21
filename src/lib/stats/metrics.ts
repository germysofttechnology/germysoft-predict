/**
 * Métriques d'évaluation des probabilités (Performance Lab, Phase 9).
 */

/** Score de Brier multi-classes : Σ (p_k − o_k)². 0 = parfait, 2 = pire. */
export function brierScore(probs: number[], outcomeIndex: number): number {
  return probs.reduce((s, p, k) => s + (p - (k === outcomeIndex ? 1 : 0)) ** 2, 0);
}

/** Log loss d'une prédiction (probabilité bornée pour éviter log(0)). */
export function logLoss(probs: number[], outcomeIndex: number, eps = 1e-12): number {
  return -Math.log(Math.min(1 - eps, Math.max(eps, probs[outcomeIndex])));
}

export const mean = (values: number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : NaN);

export function argmax(values: number[]): number {
  return values.reduce((best, v, i, arr) => (v > arr[best] ? i : best), 0);
}
