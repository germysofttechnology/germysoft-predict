/** Durée minimale de l'écran de démarrage, pour qu'il reste lisible même si la session répond vite. */
export const SPLASH_MIN_MS = 1000;

/** L'écran de démarrage se retire quand la session est vérifiée ET que la durée minimale est écoulée. */
export function isSplashDone(authLoading: boolean, elapsedMs: number, minMs: number = SPLASH_MIN_MS): boolean {
  return !authLoading && elapsedMs >= minMs;
}
