/**
 * Estimation indicative pendant un match, à partir des buts attendus d'avant-match du moteur :
 * les buts restants suivent une loi de Poisson proportionnelle au temps restant
 * (93 minutes en moyenne, arrêts de jeu compris), ajoutés au score actuel.
 *
 * Limites, affichées à l'utilisateur : ni expulsions, ni changements tactiques, ni
 * prolongations ; aucune donnée de jeu en direct n'est utilisée. Rien n'est enregistré.
 */
export interface InPlayInput {
  expectedGoals: { home: number; away: number };
  score: { home: number; away: number };
  minute: number | null;
  phase?: string | null;
}

export interface InPlayEstimate {
  probabilities: { home: number; draw: number; away: number };
  /** Part du temps de jeu restant (0 à 1) */
  remaining: number;
  /** Prochain but : domicile, extérieur, aucun */
  nextGoal: { home: number; away: number; none: number };
  /** Buts attendus en fin de match (score actuel + buts restants attendus) */
  expectedFinal: { home: number; away: number };
}

export const MATCH_MINUTES = 93;
const UNSUPPORTED = new Set(["ET", "BT", "P", "PEN", "SUSP", "INT", "AET"]);
const MAX_GOALS = 12;

function poisson(lambda: number): number[] {
  const p = new Array<number>(MAX_GOALS + 1);
  p[0] = Math.exp(-lambda);
  for (let k = 1; k <= MAX_GOALS; k++) p[k] = (p[k - 1] * lambda) / k;
  return p;
}

export function inPlayEstimate(i: InPlayInput): InPlayEstimate | null {
  if (i.phase && UNSUPPORTED.has(i.phase.toUpperCase())) return null;
  const minute = i.phase?.toUpperCase() === "HT" ? 45 : i.minute;
  if (minute == null || !Number.isFinite(minute) || minute < 0) return null;
  const { home: xh, away: xa } = i.expectedGoals;
  if (!(xh >= 0 && xa >= 0)) return null;
  const remaining = Math.max(0, MATCH_MINUTES - minute) / MATCH_MINUTES;
  const lh = xh * remaining;
  const la = xa * remaining;
  const ph = poisson(lh);
  const pa = poisson(la);
  let home = 0;
  let draw = 0;
  let away = 0;
  for (let h = 0; h <= MAX_GOALS; h++) {
    for (let a = 0; a <= MAX_GOALS; a++) {
      const p = ph[h] * pa[a];
      const fh = i.score.home + h;
      const fa = i.score.away + a;
      if (fh > fa) home += p;
      else if (fh === fa) draw += p;
      else away += p;
    }
  }
  const total = home + draw + away;
  const none = Math.exp(-(lh + la));
  return {
    probabilities: { home: home / total, draw: draw / total, away: away / total },
    remaining,
    nextGoal: lh + la > 0 ? { home: (lh / (lh + la)) * (1 - none), away: (la / (lh + la)) * (1 - none), none } : { home: 0, away: 0, none: 1 },
    expectedFinal: { home: i.score.home + lh, away: i.score.away + la },
  };
}
