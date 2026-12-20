/**
 * Validation pure de la demande de suppression de compte (testée par Vitest).
 * Aucune dépendance Deno : la fonction `index.ts` se charge des appels réseau.
 */
export const DELETE_CONFIRMATION = "SUPPRIMER";

export type DeleteRequest = { ok: true } | { ok: false; status: 400; error: string };

export function validateDeleteRequest(body: unknown): DeleteRequest {
  const b = (body && typeof body === "object" ? body : {}) as { action?: unknown; confirm?: unknown };
  if (b.action !== "delete") return { ok: false, status: 400, error: "Action inconnue : delete." };
  if (b.confirm !== DELETE_CONFIRMATION) {
    return { ok: false, status: 400, error: `Confirmation manquante : saisissez ${DELETE_CONFIRMATION}.` };
  }
  return { ok: true };
}

/** Extrait le jeton « Bearer » d'un en-tête Authorization, ou null. */
export function bearerToken(header: string | null): string | null {
  const token = header?.replace(/^Bearer\s+/i, "").trim();
  return token ? token : null;
}
