/**
 * Comparaison d'un secret (jeton, clé) sans sortie anticipée.
 * Le parcours couvre toujours la longueur maximale des deux chaînes et les écarts de
 * longueur entrent dans le résultat, pour ne pas révéler la longueur du secret par le temps de réponse.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const n = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) {
    diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  }
  return diff === 0;
}
