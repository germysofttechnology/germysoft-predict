/**
 * Marchés dérivés de la matrice des scores.
 *
 * Seuls les marchés calculables à partir des buts sont produits. Mi-temps,
 * corners et cartons exigent des données que le modèle n'utilise pas : ils ne
 * sont pas estimés plutôt que d'être inventés.
 */
import type { P3 } from "./math.ts";
import type { MarketProbability, ScoreProbability } from "./types.ts";

export function oneXTwo(matrix: readonly number[][]): P3 {
  let h = 0;
  let d = 0;
  let a = 0;
  matrix.forEach((row, i) =>
    row.forEach((p, j) => {
      if (i > j) h += p;
      else if (i === j) d += p;
      else a += p;
    }),
  );
  return [h, d, a];
}

/**
 * Ajuste la matrice pour que ses probabilités 1X2 égalent une cible (sortie
 * calibrée de l'ensemble), en conservant la forme de la distribution des
 * scores à l'intérieur de chaque issue.
 */
export function reshapeTo1X2(matrix: readonly number[][], target: P3): number[][] {
  const current = oneXTwo(matrix);
  const f = current.map((c, k) => (c > 1e-12 ? target[k] / c : 0));
  return matrix.map((row, i) => row.map((p, j) => p * (i > j ? f[0] : i === j ? f[1] : f[2])));
}

const fair = (p: number) => (p > 1e-6 ? 1 / p : null);
const line = (l: number) => l.toFixed(1).replace(".", ",");

export function topScores(matrix: readonly number[][], count = 8): ScoreProbability[] {
  const all: ScoreProbability[] = [];
  matrix.forEach((row, i) => row.forEach((p, j) => all.push({ home: i, away: j, p })));
  return all.sort((a, b) => b.p - a.p).slice(0, count);
}

/** Matrice réduite à 0..goals buts pour l'affichage, avec la masse restante. */
export function compactMatrix(matrix: readonly number[][], goals = 6): { goals: number; cells: number[][]; other: number } {
  let inside = 0;
  const cells = Array.from({ length: goals + 1 }, (_, i) =>
    Array.from({ length: goals + 1 }, (_, j) => {
      const v = matrix[i]?.[j] ?? 0;
      inside += v;
      return v;
    }),
  );
  return { goals, cells, other: Math.max(0, 1 - inside) };
}

export function deriveMarkets(matrix: readonly number[][]): MarketProbability[] {
  const [home, draw, away] = oneXTwo(matrix);
  const totals: number[] = [];
  const homeGoals: number[] = [];
  const awayGoals: number[] = [];
  let btts = 0;
  matrix.forEach((row, i) =>
    row.forEach((p, j) => {
      totals[i + j] = (totals[i + j] ?? 0) + p;
      homeGoals[i] = (homeGoals[i] ?? 0) + p;
      awayGoals[j] = (awayGoals[j] ?? 0) + p;
      if (i > 0 && j > 0) btts += p;
    }),
  );
  const atMost = (dist: number[], n: number) => dist.slice(0, n + 1).reduce((s, v) => s + (v ?? 0), 0);
  const out: MarketProbability[] = [];
  const add = (market: string, selection: string, label: string, probability: number) =>
    out.push({ market, selection, label, probability, fairOdds: fair(probability) });

  add("FT_1X2", "home", "Victoire domicile", home);
  add("FT_1X2", "draw", "Match nul", draw);
  add("FT_1X2", "away", "Victoire extérieur", away);
  add("DC", "1X", "Domicile ou nul", home + draw);
  add("DC", "X2", "Nul ou extérieur", draw + away);
  add("DC", "12", "Domicile ou extérieur", home + away);
  const decisive = home + away;
  if (decisive > 1e-9) {
    add("DNB", "home", "Domicile (remboursé si nul)", home / decisive);
    add("DNB", "away", "Extérieur (remboursé si nul)", away / decisive);
  }
  for (const l of [0.5, 1.5, 2.5, 3.5, 4.5]) {
    const under = atMost(totals, Math.floor(l));
    add(`OU_${l.toFixed(1)}`, "over", `Plus de ${line(l)} buts`, 1 - under);
    add(`OU_${l.toFixed(1)}`, "under", `Moins de ${line(l)} buts`, under);
  }
  add("BTTS", "yes", "Les deux équipes marquent", btts);
  add("BTTS", "no", "Au moins une équipe ne marque pas", 1 - btts);
  for (const l of [0.5, 1.5, 2.5]) {
    const uh = atMost(homeGoals, Math.floor(l));
    const ua = atMost(awayGoals, Math.floor(l));
    add("TEAM_GOALS_HOME", `over_${l.toFixed(1)}`, `Domicile plus de ${line(l)} but${l > 1 ? "s" : ""}`, 1 - uh);
    add("TEAM_GOALS_HOME", `under_${l.toFixed(1)}`, `Domicile moins de ${line(l)} but${l > 1 ? "s" : ""}`, uh);
    add("TEAM_GOALS_AWAY", `over_${l.toFixed(1)}`, `Extérieur plus de ${line(l)} but${l > 1 ? "s" : ""}`, 1 - ua);
    add("TEAM_GOALS_AWAY", `under_${l.toFixed(1)}`, `Extérieur moins de ${line(l)} but${l > 1 ? "s" : ""}`, ua);
  }
  for (const s of topScores(matrix, 10)) add("CS", `${s.home}-${s.away}`, `Score exact ${s.home}-${s.away}`, s.p);
  return out;
}

/** Retire la marge du bookmaker par normalisation proportionnelle. */
export function marginFreeProbabilities(odds: readonly number[]): number[] {
  const inv = odds.map((o) => 1 / o);
  const s = inv.reduce((a, b) => a + b, 0);
  return inv.map((v) => v / s);
}

/** Espérance d'une mise unitaire : EV = p × cote − 1. Positive ≠ gain garanti. */
export const expectedValue = (probability: number, odds: number) => probability * odds - 1;
