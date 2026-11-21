/**
 * Modèle de Poisson indépendant pour le football.
 * Base du moteur statistique GermySoft (Phase 4 : Dixon-Coles, Elo,
 * calibration… viendront s'ajouter sans changer cette interface).
 */

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  let logP = -lambda + k * Math.log(lambda);
  for (let i = 2; i <= k; i++) logP -= Math.log(i);
  return Math.exp(logP);
}

/** Matrice P(buts domicile = i, buts extérieur = j), tronquée à maxGoals puis renormalisée. */
export function scoreMatrix(lambdaHome: number, lambdaAway: number, maxGoals = 10): number[][] {
  const home = Array.from({ length: maxGoals + 1 }, (_, i) => poissonPmf(i, lambdaHome));
  const away = Array.from({ length: maxGoals + 1 }, (_, j) => poissonPmf(j, lambdaAway));
  const m = home.map((ph) => away.map((pa) => ph * pa));
  const total = m.flat().reduce((s, v) => s + v, 0);
  return m.map((row) => row.map((v) => v / total));
}

export interface FootballMarketProbabilities {
  home: number;
  draw: number;
  away: number;
  /** Probabilité de plus de N,5 buts (clé = 0.5, 1.5, …) */
  over: Record<string, number>;
  bttsYes: number;
  /** Score le plus probable */
  topScore: { home: number; away: number; p: number };
}

export function marketsFromMatrix(m: number[][]): FootballMarketProbabilities {
  let home = 0;
  let draw = 0;
  let away = 0;
  let btts = 0;
  const totals: number[] = [];
  let top = { home: 0, away: 0, p: 0 };
  m.forEach((row, i) =>
    row.forEach((p, j) => {
      if (i > j) home += p;
      else if (i === j) draw += p;
      else away += p;
      if (i > 0 && j > 0) btts += p;
      totals[i + j] = (totals[i + j] ?? 0) + p;
      if (p > top.p) top = { home: i, away: j, p };
    }),
  );
  const over: Record<string, number> = {};
  for (const line of [0.5, 1.5, 2.5, 3.5, 4.5]) {
    const under = totals.slice(0, Math.floor(line) + 1).reduce((s, v) => s + (v ?? 0), 0);
    over[line.toFixed(1)] = 1 - under;
  }
  return { home, draw, away, over, bttsYes: btts, topScore: top };
}

export function footballMarkets(lambdaHome: number, lambdaAway: number): FootballMarketProbabilities {
  return marketsFromMatrix(scoreMatrix(lambdaHome, lambdaAway));
}
