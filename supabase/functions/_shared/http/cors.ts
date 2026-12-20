/**
 * Partage des origines autorisées (CORS) pour les Edge Functions.
 * Code pur, sans API Deno : testé par Vitest. Les en-têtes Allow-Headers / Allow-Methods
 * restent dans chaque fonction ; ce module ne décide que de l'origine.
 */

/** Origines de développement, toujours autorisées (npm run dev et npm run preview). */
export const DEV_ORIGINS = ["http://localhost:8080", "http://localhost:4173"] as const;

/** Liste d'origines : développement + valeur de ALLOWED_ORIGINS (séparées par des virgules). */
export function parseAllowedOrigins(envValue: string | null | undefined): string[] {
  const configured = (envValue ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter((o) => /^https?:\/\/[^\s/]+$/.test(o));
  return [...new Set([...DEV_ORIGINS, ...configured])];
}

type Handler = (req: Request) => Response | Promise<Response>;

/**
 * Enveloppe un gestionnaire : répond aux requêtes préalables (OPTIONS) et ajoute
 * Access-Control-Allow-Origin uniquement pour une origine autorisée.
 * Une origine inconnue ne reçoit aucun en-tête ACAO : le navigateur bloque la lecture.
 */
export function withCors(handler: Handler, allowed: readonly string[]): (req: Request) => Promise<Response> {
  return async (req) => {
    const origin = req.headers.get("origin");
    const grant = origin !== null && allowed.includes(origin) ? origin : null;
    const decorate = (res: Response): Response => {
      const headers = new Headers(res.headers);
      headers.append("Vary", "Origin");
      if (grant) headers.set("Access-Control-Allow-Origin", grant);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    };
    if (req.method === "OPTIONS") return decorate(new Response(null, { status: 204 }));
    return decorate(await handler(req));
  };
}
