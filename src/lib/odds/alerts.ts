/**
 * Alertes de cotes personnalisées : règle de déclenchement et validation du seuil.
 * Même règle que private.check_odds_alerts (SQL) : « au moins » = cote ≥ seuil ; « au plus » = cote ≤ seuil.
 */
export type AlertDirection = "at_least" | "at_most";

export const MAX_ACTIVE_ALERTS = 20;

export function isAlertMet(direction: AlertDirection, threshold: number, odds: number): boolean {
  if (!Number.isFinite(odds) || !Number.isFinite(threshold)) return false;
  return direction === "at_least" ? odds >= threshold : odds <= threshold;
}

export type ThresholdResult = { ok: true; value: number } | { ok: false; message: string };

/** Accepte la virgule française. Bornes identiques à la contrainte SQL : 1 < seuil ≤ 1000. */
export function validateAlertThreshold(raw: string): ThresholdResult {
  const value = Number(raw.trim().replace(",", "."));
  if (raw.trim() === "" || !Number.isFinite(value)) return { ok: false, message: "Indiquez un seuil de cote." };
  if (value <= 1) return { ok: false, message: "Le seuil doit être supérieur à 1,00." };
  if (value > 1000) return { ok: false, message: "Le seuil ne peut pas dépasser 1000." };
  return { ok: true, value: Math.round(value * 100) / 100 };
}
