import { ProviderError, type HttpClient, type HttpResponse } from "./types.ts";

/**
 * Client HTTP avec délai d'attente, nouvelles tentatives (backoff exponentiel)
 * et classification des erreurs. Les erreurs d'authentification ne sont jamais retentées.
 */
export function createHttpClient(opts: { timeoutMs?: number; retries?: number; fetchImpl?: typeof fetch } = {}): HttpClient {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const retries = opts.retries ?? 2;
  const doFetch = opts.fetchImpl ?? fetch;

  return async (url, init) => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await doFetch(url, { headers: init?.headers, signal: controller.signal });
        const headers: Record<string, string> = {};
        res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
        const text = await res.text();
        let body: unknown = text;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          /* corps non JSON conservé tel quel */
        }
        const out: HttpResponse = { status: res.status, headers, body };
        if (res.status === 401 || res.status === 403) {
          throw new ProviderError(`Accès refusé par le fournisseur (HTTP ${res.status}). Vérifiez la clé d'API.`, "auth");
        }
        if (res.status === 429) {
          throw new ProviderError("Quota du fournisseur atteint (HTTP 429).", "rate_limit");
        }
        if (res.status >= 500) {
          lastError = new ProviderError(`Fournisseur indisponible (HTTP ${res.status}).`, "unavailable");
        } else {
          return out;
        }
      } catch (e) {
        if (e instanceof ProviderError && (e.kind === "auth" || e.kind === "rate_limit")) throw e;
        lastError =
          e instanceof ProviderError
            ? e
            : new ProviderError(
                e instanceof Error && e.name === "AbortError" ? `Délai d'attente dépassé (${timeoutMs} ms).` : `Erreur réseau : ${String(e)}`,
                "unavailable",
              );
      } finally {
        clearTimeout(timer);
      }
      if (attempt < retries) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
    throw lastError;
  };
}

export const qs = (params: Record<string, string | number | undefined | null>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");

/** Liste des dates YYYY-MM-DD entre deux bornes incluses. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length < 31) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export const toInt = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);
