/**
 * Génération de championnats FICTIFS à forces connues.
 *
 * Sert à deux choses : vérifier que le moteur retrouve des paramètres connus
 * (tests) et alimenter le mode démonstration avec un historique clairement
 * identifié comme fictif. Jamais utilisé en production.
 */
import { tau } from "./dixonColes.ts";
import { DAY_MS, mulberry32, type Rng, sampleNormal, samplePoisson } from "./math.ts";
import type { HistoricalMatch } from "./types.ts";

export interface SimulatedTeam {
  name: string;
  attack: number;
  defence: number;
}

export interface LeagueSpec {
  teams: SimulatedTeam[];
  seasons: number;
  /** Début de la première saison (ms). */
  start: number;
  base: number;
  homeAdvantage: number;
  rho: number;
  seed: number;
  /** Jours entre deux journées. */
  roundGapDays?: number;
  /** Jours entre deux saisons. */
  seasonGapDays?: number;
  /** Variation aléatoire des forces d'une saison à l'autre (écart-type du log). */
  drift?: number;
}

function sampleDcScore(rng: Rng, lh: number, la: number, rho: number): [number, number] {
  const tmax = Math.max(1, 1 - lh * la * rho, 1 + lh * rho, 1 + la * rho, 1 - rho);
  for (;;) {
    const x = samplePoisson(rng, lh);
    const y = samplePoisson(rng, la);
    if (rng() * tmax <= tau(x, y, lh, la, rho)) return [x, y];
  }
}

/** Calendrier aller-retour par la méthode du cercle. */
export function roundRobin(n: number): [number, number][][] {
  const ids = Array.from({ length: n % 2 ? n + 1 : n }, (_, i) => i);
  const rounds: [number, number][][] = [];
  const m = ids.length;
  for (let r = 0; r < m - 1; r++) {
    const pairs: [number, number][] = [];
    for (let i = 0; i < m / 2; i++) {
      const a = ids[i];
      const b = ids[m - 1 - i];
      if (a < n && b < n) pairs.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(pairs);
    ids.splice(1, 0, ids.pop()!);
  }
  return [...rounds, ...rounds.map((p) => p.map(([a, b]) => [b, a] as [number, number]))];
}

export function simulateLeague(spec: LeagueSpec): { matches: HistoricalMatch[]; strengths: SimulatedTeam[][] } {
  const rng = mulberry32(spec.seed);
  const roundGap = (spec.roundGapDays ?? 7) * DAY_MS;
  const seasonGap = (spec.seasonGapDays ?? 70) * DAY_MS;
  const drift = spec.drift ?? 0;
  const schedule = roundRobin(spec.teams.length);
  const matches: HistoricalMatch[] = [];
  const strengths: SimulatedTeam[][] = [];
  let current = spec.teams.map((t) => ({ ...t }));
  let time = spec.start;
  for (let s = 0; s < spec.seasons; s++) {
    if (s > 0 && drift > 0) {
      current = current.map((t) => ({
        ...t,
        attack: t.attack * Math.exp(drift * sampleNormal(rng)),
        defence: t.defence * Math.exp(drift * sampleNormal(rng)),
      }));
    }
    strengths.push(current.map((t) => ({ ...t })));
    schedule.forEach((pairs, r) => {
      const day = time + r * roundGap;
      pairs.forEach(([h, a], k) => {
        const lh = spec.base * spec.homeAdvantage * current[h].attack * current[a].defence;
        const la = spec.base * current[a].attack * current[h].defence;
        const [hg, ag] = sampleDcScore(rng, lh, la, spec.rho);
        matches.push({
          id: `s${s}-r${r}-${k}`,
          kickoff: day + k * 2 * 3_600_000,
          home: current[h].name,
          away: current[a].name,
          homeGoals: hg,
          awayGoals: ag,
        });
      });
    });
    time += schedule.length * roundGap + seasonGap;
  }
  return { matches, strengths };
}

/** Équipes fictives aux forces étalées de manière réaliste (log-normales). */
export function fictionalTeams(count: number, seed: number, spread = 0.22): SimulatedTeam[] {
  const rng = mulberry32(seed);
  return Array.from({ length: count }, (_, i) => {
    const quality = sampleNormal(rng) * spread;
    return {
      name: `Équipe fictive ${String(i + 1).padStart(2, "0")}`,
      attack: Math.exp(quality + 0.08 * sampleNormal(rng)),
      defence: Math.exp(-quality + 0.08 * sampleNormal(rng)),
    };
  });
}
