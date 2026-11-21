/**
 * Agrégation des estimations des modèles (moteur de consensus, Phase 6).
 * Pas de vote majoritaire : moyenne pondérée + mesures de dispersion.
 */

export interface ModelEstimate {
  model: string;
  probability: number;
  weight: number;
}

export function weightedMean(estimates: ModelEstimate[]): number {
  const w = estimates.reduce((s, e) => s + e.weight, 0);
  if (w <= 0) return NaN;
  return estimates.reduce((s, e) => s + e.probability * e.weight, 0) / w;
}

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Écart max − min entre modèles. */
export const spread = (values: number[]) => (values.length ? Math.max(...values) - Math.min(...values) : NaN);

export function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const m = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1));
}

export type DisagreementLevel = "faible" | "modéré" | "élevé";

/** Indice de désaccord : écart-type des estimations, en points de probabilité. */
export function disagreementLevel(values: number[]): { index: number; level: DisagreementLevel } {
  const index = standardDeviation(values) * 100;
  const level: DisagreementLevel = index < 3 ? "faible" : index < 6 ? "modéré" : "élevé";
  return { index, level };
}
