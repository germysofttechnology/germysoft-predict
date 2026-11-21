/**
 * Outils de cotes décimales — formules du cahier des charges (section 11).
 */

/** Probabilité implicite = 1 / cote décimale */
export const impliedProbability = (decimalOdds: number) => 1 / decimalOdds;

/** Marge du bookmaker (overround) = Σ(1/cote) − 1 */
export const bookmakerMargin = (odds: number[]) => odds.reduce((s, o) => s + 1 / o, 0) - 1;

/**
 * Probabilités de marché sans marge (méthode proportionnelle).
 * D'autres méthodes (Shin, puissance) pourront être ajoutées en Phase 8.
 */
export function removeMarginProportional(odds: number[]): number[] {
  const raw = odds.map((o) => 1 / o);
  const total = raw.reduce((s, v) => s + v, 0);
  return raw.map((v) => v / total);
}

/** EV = (Probabilité estimée × cote) − 1 */
export const expectedValue = (probability: number, decimalOdds: number) => probability * decimalOdds - 1;

/** Cote « juste » correspondant à une probabilité. */
export const fairOdds = (probability: number) => 1 / probability;

/** Construit des cotes à partir de probabilités et d'une marge donnée (utilisé pour la démo). */
export function oddsWithMargin(probabilities: number[], margin: number): number[] {
  return probabilities.map((p) => Math.max(1.01, Math.round((1 / (p * (1 + margin))) * 100) / 100));
}
