/**
 * Indicateurs séquentiels : Elo et forme récente.
 *
 * Chaque indicateur d'un match est calculé AVANT ce match, uniquement à
 * partir des résultats antérieurs. Aucune information future ne peut donc
 * fuiter dans l'apprentissage ou la validation.
 */
import { DAY_MS } from "./math.ts";
import type { Fixture, HistoricalMatch } from "./types.ts";

export interface EloOptions {
  k: number;
  homeAdvantage: number;
  initial: number;
  /** Au-delà de cet intervalle sans match (inter-saison), la note revient partiellement vers la moyenne. */
  seasonGapDays: number;
  regression: number;
}

export const DEFAULT_ELO: EloOptions = { k: 20, homeAdvantage: 65, initial: 1500, seasonGapDays: 60, regression: 0.2 };

/** Multiplicateur d'écart de buts (World Football Elo Ratings). */
export function goalMultiplier(goalDiff: number): number {
  const d = Math.abs(goalDiff);
  if (d <= 1) return 1;
  if (d === 2) return 1.5;
  return (11 + d) / 8;
}

export const eloExpected = (ratingDiff: number) => 1 / (1 + 10 ** (-ratingDiff / 400));

export const FEATURE_NAMES = [
  "Écart Elo (avantage du terrain inclus)",
  "Buts marqués récents — domicile",
  "Buts encaissés récents — domicile",
  "Buts marqués récents — extérieur",
  "Buts encaissés récents — extérieur",
  "Écart de points récents",
] as const;

export interface Sample {
  /** Vecteur d'indicateurs avant le match (voir FEATURE_NAMES). */
  x: number[];
  homeCount: number;
  awayCount: number;
  kickoff: number;
}

export interface TeamState {
  elo: number;
  gf: number;
  ga: number;
  pts: number;
  count: number;
  last: number;
}

export interface Indicators {
  /** Indicateurs de chaque match de l'historique (même ordre). */
  samples: Sample[];
  /** Indicateurs des rencontres à venir (état après tout l'historique). */
  fixtures: Map<string, Sample>;
  teams: Map<string, TeamState>;
  elo: EloOptions;
}

const FORM_ALPHA = 0.12;

/** L'historique doit être trié par date croissante. */
export function computeIndicators(history: readonly HistoricalMatch[], fixtures: readonly Fixture[], elo: EloOptions = DEFAULT_ELO): Indicators {
  const teams = new Map<string, TeamState>();
  let leagueGoals = 0;
  let leaguePoints = 0;
  let leagueTeamMatches = 0;

  const leagueMeans = () =>
    leagueTeamMatches > 0 ? { goals: leagueGoals / leagueTeamMatches, points: leaguePoints / leagueTeamMatches } : { goals: 1.35, points: 1.37 };

  const state = (name: string, at: number): TeamState => {
    let s = teams.get(name);
    if (!s) {
      const lm = leagueMeans();
      s = { elo: elo.initial, gf: lm.goals, ga: lm.goals, pts: lm.points, count: 0, last: at };
      teams.set(name, s);
    } else if (at - s.last > elo.seasonGapDays * DAY_MS) {
      s.elo += elo.regression * (elo.initial - s.elo);
    }
    return s;
  };

  const featuresOf = (h: TeamState, a: TeamState): number[] => [(h.elo + elo.homeAdvantage - a.elo) / 100, h.gf, h.ga, a.gf, a.ga, h.pts - a.pts];

  const samples: Sample[] = [];
  for (const m of history) {
    const h = state(m.home, m.kickoff);
    const a = state(m.away, m.kickoff);
    samples.push({ x: featuresOf(h, a), homeCount: h.count, awayCount: a.count, kickoff: m.kickoff });

    // Mise à jour après le match
    const dr = h.elo + elo.homeAdvantage - a.elo;
    const w = m.homeGoals > m.awayGoals ? 1 : m.homeGoals === m.awayGoals ? 0.5 : 0;
    const change = elo.k * goalMultiplier(m.homeGoals - m.awayGoals) * (w - eloExpected(dr));
    h.elo += change;
    a.elo -= change;
    const hp = w === 1 ? 3 : w === 0.5 ? 1 : 0;
    const ap = w === 0 ? 3 : w === 0.5 ? 1 : 0;
    h.gf += FORM_ALPHA * (m.homeGoals - h.gf);
    h.ga += FORM_ALPHA * (m.awayGoals - h.ga);
    h.pts += FORM_ALPHA * (hp - h.pts);
    a.gf += FORM_ALPHA * (m.awayGoals - a.gf);
    a.ga += FORM_ALPHA * (m.homeGoals - a.ga);
    a.pts += FORM_ALPHA * (ap - a.pts);
    h.count++;
    a.count++;
    h.last = m.kickoff;
    a.last = m.kickoff;
    leagueGoals += m.homeGoals + m.awayGoals;
    leaguePoints += hp + ap;
    leagueTeamMatches += 2;
  }

  const fx = new Map<string, Sample>();
  for (const f of fixtures) {
    const known = (name: string) => teams.get(name);
    const lm = leagueMeans();
    const fresh = (): TeamState => ({ elo: elo.initial, gf: lm.goals, ga: lm.goals, pts: lm.points, count: 0, last: f.kickoff });
    const regressed = (s: TeamState): TeamState =>
      f.kickoff - s.last > elo.seasonGapDays * DAY_MS ? { ...s, elo: s.elo + elo.regression * (elo.initial - s.elo) } : s;
    const h = known(f.home) ? regressed(known(f.home)!) : fresh();
    const a = known(f.away) ? regressed(known(f.away)!) : fresh();
    fx.set(f.id, { x: featuresOf(h, a), homeCount: h.count, awayCount: a.count, kickoff: f.kickoff });
  }

  return { samples, fixtures: fx, teams, elo };
}
