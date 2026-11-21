/**
 * Forces offensives et défensives des équipes — modèle de Poisson bayésien.
 *
 *   buts domicile  ~ Poisson(base × avantage × attaque_dom × défense_ext)
 *   buts extérieur ~ Poisson(base × attaque_ext × défense_dom)
 *
 * « défense » mesure une faiblesse : > 1 signifie que l'équipe encaisse plus
 * que la moyenne. Chaque force reçoit un a priori Gamma(k, k) de moyenne 1 :
 * conjugué de la loi de Poisson, il donne la moyenne a posteriori
 * (k + buts observés) / (k + buts attendus). Une équipe avec peu de matchs
 * reste donc proche de la moyenne au lieu d'afficher des forces extrêmes.
 * Les matchs anciens pèsent moins (demi-vie configurable).
 */
import { DAY_MS } from "./math.ts";
import type { HistoricalMatch } from "./types.ts";

export interface TeamStrength {
  attack: number;
  defence: number;
  /** Paramètres de la loi a posteriori Gamma(forme, taux) de chaque force. */
  attackShape: number;
  attackRate: number;
  defenceShape: number;
  defenceRate: number;
  matches: number;
  weight: number;
  lastPlayed: number;
}

export interface RatingsModel {
  base: number;
  homeAdvantage: number;
  teams: Map<string, TeamStrength>;
  /** Force de l'a priori, en buts « pseudo-observés ». */
  prior: number;
  meanGoals: number;
  matches: number;
  iterations: number;
  converged: boolean;
  asOf: number;
}

export interface RatingsOptions {
  asOf: number;
  halfLifeDays: number;
  priorMatches: number;
  maxIterations?: number;
  tolerance?: number;
}

export function decayWeight(ageMs: number, halfLifeDays: number): number {
  return Math.pow(0.5, Math.max(0, ageMs) / (halfLifeDays * DAY_MS));
}

const DEFAULT_BASE = 1.2;
const DEFAULT_HOME_ADVANTAGE = 1.2;

export function fitRatings(matches: readonly HistoricalMatch[], opts: RatingsOptions): RatingsModel {
  const maxIterations = opts.maxIterations ?? 1000;
  const tolerance = opts.tolerance ?? 1e-7;
  const index = new Map<string, number>();
  const names: string[] = [];
  const idx = (name: string) => {
    let i = index.get(name);
    if (i === undefined) {
      i = names.length;
      index.set(name, i);
      names.push(name);
    }
    return i;
  };

  const rows: { h: number; a: number; hg: number; ag: number; w: number }[] = [];
  for (const m of matches) {
    if (m.kickoff >= opts.asOf) continue;
    rows.push({ h: idx(m.home), a: idx(m.away), hg: m.homeGoals, ag: m.awayGoals, w: decayWeight(opts.asOf - m.kickoff, opts.halfLifeDays) });
  }

  const T = names.length;
  const counts = new Array<number>(T).fill(0);
  const weights = new Array<number>(T).fill(0);
  const last = new Array<number>(T).fill(0);
  let sw = 0;
  let swH = 0;
  let swA = 0;
  for (const m of matches) {
    if (m.kickoff >= opts.asOf) continue;
    const h = index.get(m.home)!;
    const a = index.get(m.away)!;
    counts[h]++;
    counts[a]++;
    last[h] = Math.max(last[h], m.kickoff);
    last[a] = Math.max(last[a], m.kickoff);
  }
  for (const r of rows) {
    sw += r.w;
    swH += r.w * r.hg;
    swA += r.w * r.ag;
    weights[r.h] += r.w;
    weights[r.a] += r.w;
  }

  if (!rows.length || sw <= 0) {
    return {
      base: DEFAULT_BASE,
      homeAdvantage: DEFAULT_HOME_ADVANTAGE,
      teams: new Map(),
      prior: opts.priorMatches * DEFAULT_BASE,
      meanGoals: DEFAULT_BASE,
      matches: 0,
      iterations: 0,
      converged: false,
      asOf: opts.asOf,
    };
  }

  const meanGoals = (swH + swA) / (2 * sw);
  const k = Math.max(1e-6, opts.priorMatches * meanGoals);
  let base = Math.max(0.05, swA / sw);
  let hfa = Math.max(0.5, Math.min(2.5, swH / sw / base));
  const att = new Array<number>(T).fill(1);
  const def = new Array<number>(T).fill(1);
  const gA = new Array<number>(T);
  const eA = new Array<number>(T);
  const gD = new Array<number>(T);
  const eD = new Array<number>(T);

  let iterations = 0;
  let converged = false;
  for (; iterations < maxIterations; iterations++) {
    let delta = 0;

    gA.fill(0);
    eA.fill(0);
    for (const r of rows) {
      gA[r.h] += r.w * r.hg;
      eA[r.h] += r.w * base * hfa * def[r.a];
      gA[r.a] += r.w * r.ag;
      eA[r.a] += r.w * base * def[r.h];
    }
    for (let i = 0; i < T; i++) {
      const next = (k + gA[i]) / (k + eA[i]);
      delta = Math.max(delta, Math.abs(next - att[i]) / att[i]);
      att[i] = next;
    }

    gD.fill(0);
    eD.fill(0);
    for (const r of rows) {
      gD[r.a] += r.w * r.hg;
      eD[r.a] += r.w * base * hfa * att[r.h];
      gD[r.h] += r.w * r.ag;
      eD[r.h] += r.w * base * att[r.a];
    }
    for (let i = 0; i < T; i++) {
      const next = (k + gD[i]) / (k + eD[i]);
      delta = Math.max(delta, Math.abs(next - def[i]) / def[i]);
      def[i] = next;
    }

    let sA = 0;
    let sH = 0;
    for (const r of rows) {
      sA += r.w * att[r.a] * def[r.h];
      sH += r.w * att[r.h] * def[r.a];
    }
    const nextBase = Math.max(0.05, swA / sA);
    const nextHfa = Math.max(0.5, Math.min(2.5, swH / sH / nextBase));
    delta = Math.max(delta, Math.abs(nextBase - base) / base, Math.abs(nextHfa - hfa) / hfa);
    base = nextBase;
    hfa = nextHfa;

    if (delta < tolerance) {
      converged = true;
      iterations++;
      break;
    }
  }

  // Lois a posteriori conditionnelles (exposition calculée avec les forces finales)
  gA.fill(0);
  eA.fill(0);
  gD.fill(0);
  eD.fill(0);
  for (const r of rows) {
    gA[r.h] += r.w * r.hg;
    eA[r.h] += r.w * base * hfa * def[r.a];
    gA[r.a] += r.w * r.ag;
    eA[r.a] += r.w * base * def[r.h];
    gD[r.a] += r.w * r.hg;
    eD[r.a] += r.w * base * hfa * att[r.h];
    gD[r.h] += r.w * r.ag;
    eD[r.h] += r.w * base * att[r.a];
  }

  const teams = new Map<string, TeamStrength>();
  names.forEach((name, i) => {
    teams.set(name, {
      attack: att[i],
      defence: def[i],
      attackShape: k + gA[i],
      attackRate: k + eA[i],
      defenceShape: k + gD[i],
      defenceRate: k + eD[i],
      matches: counts[i],
      weight: weights[i],
      lastPlayed: last[i],
    });
  });

  return { base, homeAdvantage: hfa, teams, prior: k, meanGoals, matches: rows.length, iterations, converged, asOf: opts.asOf };
}

/** Équipe absente de l'historique : forces moyennes et a priori seul (incertitude maximale). */
export function priorStrength(model: RatingsModel): TeamStrength {
  return {
    attack: 1,
    defence: 1,
    attackShape: model.prior,
    attackRate: model.prior,
    defenceShape: model.prior,
    defenceRate: model.prior,
    matches: 0,
    weight: 0,
    lastPlayed: 0,
  };
}

export function strengthOf(model: RatingsModel, team: string): TeamStrength {
  return model.teams.get(team) ?? priorStrength(model);
}

export function expectedGoals(model: RatingsModel, home: string, away: string): { home: number; away: number } {
  const h = strengthOf(model, home);
  const a = strengthOf(model, away);
  return {
    home: model.base * model.homeAdvantage * h.attack * a.defence,
    away: model.base * a.attack * h.defence,
  };
}
