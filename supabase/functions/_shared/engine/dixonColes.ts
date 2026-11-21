/**
 * Correction de Dixon et Coles (1997).
 *
 * Le modèle de Poisson indépendant sous-estime en général les scores serrés
 * (0-0, 1-1) et surestime 1-0 / 0-1. Dixon et Coles multiplient ces quatre
 * cases par un facteur τ dépendant d'un paramètre ρ. La somme des corrections
 * est nulle : la loi corrigée reste une loi de probabilité.
 *
 * ρ est estimé par maximum de vraisemblance profilée (forces fixées par le
 * modèle de Poisson bayésien, mêmes poids temporels).
 */
import { poissonPmf } from "./math.ts";
import { decayWeight, expectedGoals, type RatingsModel } from "./ratings.ts";
import type { HistoricalMatch } from "./types.ts";

export function tau(x: number, y: number, lh: number, la: number, rho: number): number {
  if (x === 0 && y === 0) return 1 - lh * la * rho;
  if (x === 0 && y === 1) return 1 + lh * rho;
  if (x === 1 && y === 0) return 1 + la * rho;
  if (x === 1 && y === 1) return 1 - rho;
  return 1;
}

/** Intervalle de ρ pour lequel tous les facteurs τ restent positifs. */
export function rhoBounds(lh: number, la: number): [number, number] {
  const lo = Math.max(-1 / Math.max(lh, 1e-9), -1 / Math.max(la, 1e-9));
  const hi = Math.min(1 / Math.max(lh * la, 1e-9), 1);
  return [lo, hi];
}

export interface RhoFit {
  rho: number;
  /** Gain de log-vraisemblance pondérée par rapport à ρ = 0. */
  logLikGain: number;
  samples: number;
}

const RHO_LIMIT = 0.25;

export function fitRho(matches: readonly HistoricalMatch[], ratings: RatingsModel, opts: { asOf: number; halfLifeDays: number }): RhoFit {
  const rows: { x: number; y: number; lh: number; la: number; w: number }[] = [];
  let lo = -RHO_LIMIT;
  let hi = RHO_LIMIT;
  for (const m of matches) {
    if (m.kickoff >= opts.asOf) continue;
    if (m.homeGoals > 1 || m.awayGoals > 1) continue; // τ = 1 ailleurs : sans effet sur ρ
    const xg = expectedGoals(ratings, m.home, m.away);
    const [l, h] = rhoBounds(xg.home, xg.away);
    lo = Math.max(lo, l + 1e-6);
    hi = Math.min(hi, h - 1e-6);
    rows.push({ x: m.homeGoals, y: m.awayGoals, lh: xg.home, la: xg.away, w: decayWeight(opts.asOf - m.kickoff, opts.halfLifeDays) });
  }
  if (rows.length < 20 || lo >= hi) return { rho: 0, logLikGain: 0, samples: rows.length };

  const ll = (rho: number) => {
    let s = 0;
    for (const r of rows) s += r.w * Math.log(tau(r.x, r.y, r.lh, r.la, rho));
    return s;
  };

  // Recherche sur grille puis section dorée autour du meilleur point
  let best = 0;
  let bestLL = ll(0);
  const step = 0.005;
  for (let rho = Math.ceil(lo / step) * step; rho <= hi; rho += step) {
    const v = ll(rho);
    if (v > bestLL) {
      bestLL = v;
      best = rho;
    }
  }
  let a = Math.max(lo, best - step);
  let b = Math.min(hi, best + step);
  const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 40; i++) {
    const c = b - g * (b - a);
    const d = a + g * (b - a);
    if (ll(c) > ll(d)) b = d;
    else a = c;
  }
  const rho = (a + b) / 2;
  const final = ll(rho) >= bestLL ? rho : best;
  return { rho: final, logLikGain: ll(final) - ll(0), samples: rows.length };
}

/**
 * Matrice P(buts domicile = i, buts extérieur = j) pour i, j ∈ [0, maxGoals],
 * corrigée par Dixon-Coles puis renormalisée (troncature).
 */
export function scoreMatrix(lh: number, la: number, rho = 0, maxGoals = 10): number[][] {
  const ph = Array.from({ length: maxGoals + 1 }, (_, i) => poissonPmf(i, lh));
  const pa = Array.from({ length: maxGoals + 1 }, (_, j) => poissonPmf(j, la));
  let total = 0;
  const m = ph.map((p, i) =>
    pa.map((q, j) => {
      const v = Math.max(0, p * q * tau(i, j, lh, la, rho));
      total += v;
      return v;
    }),
  );
  return m.map((row) => row.map((v) => v / total));
}
