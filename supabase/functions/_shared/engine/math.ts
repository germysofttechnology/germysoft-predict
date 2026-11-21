/**
 * Outils numériques du moteur statistique GermySoft.
 * Module pur (aucune dépendance Deno ou navigateur) : il est exécuté côté
 * serveur par l'Edge Function « stats-engine » et, en mode démonstration,
 * dans le navigateur.
 */

/** Probabilités 1X2 dans l'ordre [domicile, nul, extérieur]. */
export type P3 = [number, number, number];

/** Issue d'un match : 0 = victoire domicile, 1 = nul, 2 = victoire extérieur. */
export type Outcome = 0 | 1 | 2;

export const DAY_MS = 86_400_000;

const LOG_FACTORIALS: number[] = [0];
for (let i = 1; i <= 170; i++) LOG_FACTORIALS[i] = LOG_FACTORIALS[i - 1] + Math.log(i);

export function logFactorial(k: number): number {
  if (k < LOG_FACTORIALS.length) return LOG_FACTORIALS[k];
  // Formule de Stirling (au-delà de 170, sans usage pratique ici)
  return k * Math.log(k) - k + 0.5 * Math.log(2 * Math.PI * k);
}

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return Math.exp(-lambda + k * Math.log(lambda) - logFactorial(k));
}

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function normalize3(p: readonly number[]): P3 {
  const s = p[0] + p[1] + p[2];
  if (!(s > 0)) return [1 / 3, 1 / 3, 1 / 3];
  return [p[0] / s, p[1] / s, p[2] / s];
}

export function outcomeOf(homeGoals: number, awayGoals: number): Outcome {
  return homeGoals > awayGoals ? 0 : homeGoals === awayGoals ? 1 : 2;
}

/** Log loss d'une prédiction 1X2 (probabilité bornée pour éviter log(0)). */
export function logLoss3(p: readonly number[], o: Outcome, eps = 1e-12): number {
  return -Math.log(clamp(p[o], eps, 1));
}

/** Score de Brier multi-classes : Σ (p_k − o_k)². 0 = parfait, 2 = pire. */
export function brier3(p: readonly number[], o: Outcome): number {
  let s = 0;
  for (let k = 0; k < 3; k++) s += (p[k] - (k === o ? 1 : 0)) ** 2;
  return s;
}

export function sigmoid(x: number): number {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}

export function softmax(values: readonly number[]): number[] {
  const max = Math.max(...values);
  const exps = values.map((v) => Math.exp(v - max));
  const s = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / s);
}

export const mean = (values: readonly number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : NaN);

export function round(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Quantile (interpolation linéaire) d'un tableau déjà trié. */
export function quantileSorted(sorted: readonly number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

// ─── Aléatoire reproductible ────────────────────────────────────────

export type Rng = () => number;

/** Générateur pseudo-aléatoire mulberry32 : rapide et reproductible à graine égale. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Loi normale centrée réduite (Box-Muller). */
export function sampleNormal(rng: Rng): number {
  const u = Math.max(rng(), 1e-300);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Loi Gamma(forme, taux) — méthode de Marsaglia et Tsang. Moyenne = forme / taux. */
export function sampleGamma(rng: Rng, shape: number, rate: number): number {
  if (shape < 1) {
    const u = Math.max(rng(), 1e-300);
    return sampleGamma(rng, shape + 1, rate) * u ** (1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = sampleNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(Math.max(u, 1e-300)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return (d * v) / rate;
  }
}

/** Loi de Poisson par inversion de la fonction de répartition (λ du football : < 10). */
export function samplePoisson(rng: Rng, lambda: number): number {
  if (lambda <= 0) return 0;
  if (lambda > 60) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * sampleNormal(rng)));
  const u = rng();
  let k = 0;
  let p = Math.exp(-lambda);
  let cdf = p;
  while (u > cdf && k < 200) {
    k++;
    p *= lambda / k;
    cdf += p;
  }
  return k;
}
