/**
 * Adaptateur The Odds API (v4) — https://the-odds-api.com/liveapi/guides/v4/
 * Clé passée en paramètre apiKey. Coût d'une requête de cotes = marchés × régions.
 * La liste des sports (/sports) ne consomme pas de quota.
 */
import { qs } from "./http.ts";
import { ProviderError, type HttpClient, type HealthResult, type OddsEvent, type OddsQuote } from "./types.ts";

const BASE = "https://api.the-odds-api.com/v4";
const TOTAL_LINES = new Set([0.5, 1.5, 2.5, 3.5, 4.5]);

// deno-lint-ignore no-explicit-any
type Any = any;

export function mapOddsEvent(e: Any): OddsEvent | null {
  if (!e?.id || !e?.home_team || !e?.away_team || !e?.commence_time) return null;
  const quotes: OddsQuote[] = [];
  for (const b of e.bookmakers ?? []) {
    for (const m of b.markets ?? []) {
      const observed = m.last_update ?? b.last_update ?? new Date().toISOString();
      for (const o of m.outcomes ?? []) {
        const price = Number(o.price);
        if (!Number.isFinite(price) || price <= 1) continue;
        if (m.key === "h2h") {
          const selection = o.name === e.home_team ? "home" : o.name === e.away_team ? "away" : /^draw$/i.test(o.name) ? "draw" : null;
          if (selection) quotes.push({ market: "FT_1X2", selection, line: null, bookmaker: b.title ?? b.key, odds: price, observed_at: observed });
        } else if (m.key === "totals" && TOTAL_LINES.has(Number(o.point))) {
          const selection = /^over$/i.test(o.name) ? "over" : /^under$/i.test(o.name) ? "under" : null;
          if (selection)
            quotes.push({
              market: `OU_${Number(o.point).toFixed(1)}`,
              selection,
              line: Number(o.point),
              bookmaker: b.title ?? b.key,
              odds: price,
              observed_at: observed,
            });
        } else if (m.key === "btts") {
          const selection = /^yes$/i.test(o.name) ? "yes" : /^no$/i.test(o.name) ? "no" : null;
          if (selection) quotes.push({ market: "BTTS", selection, line: null, bookmaker: b.title ?? b.key, odds: price, observed_at: observed });
        }
      }
    }
  }
  return {
    external_id: String(e.id),
    commence_time: new Date(e.commence_time).toISOString(),
    home_team: e.home_team,
    away_team: e.away_team,
    quotes,
  };
}

export function theOddsApiAdapter(http: HttpClient) {
  const get = async (path: string, params: Record<string, string>) => {
    const res = await http(`${BASE}${path}?${qs(params)}`);
    if (res.status === 422) throw new ProviderError(`The Odds API : ${(res.body as Any)?.message ?? "paramètres refusés"}`, "invalid_response");
    if (res.status === 404) throw new ProviderError("The Odds API : sport introuvable.", "not_supported");
    if (res.status >= 400) throw new ProviderError(`The Odds API : HTTP ${res.status}`, "invalid_response");
    return res;
  };
  return {
    id: "the-odds-api" as const,
    secretName: "THE_ODDS_API_KEY",

    async health(key: string): Promise<HealthResult> {
      const res = await get("/sports", { apiKey: key });
      const remaining = res.headers["x-requests-remaining"];
      const soccer = ((res.body as Any[]) ?? []).filter((s) => String(s.key).startsWith("soccer_")).length;
      return { ok: true, detail: `${soccer} compétitions de football disponibles`, remaining: remaining ? Number(remaining) : null };
    },

    async sportKeys(key: string): Promise<{ key: string; title: string; active: boolean }[]> {
      const res = await get("/sports", { apiKey: key, all: "true" });
      return ((res.body as Any[]) ?? []).map((s) => ({ key: s.key, title: s.title, active: Boolean(s.active) }));
    },

    async odds(key: string, sportKey: string, markets = "h2h,totals"): Promise<{ events: OddsEvent[]; remaining: number | null }> {
      const res = await get(`/sports/${encodeURIComponent(sportKey)}/odds`, {
        apiKey: key,
        regions: "eu",
        markets,
        oddsFormat: "decimal",
        dateFormat: "iso",
      });
      const events = ((res.body as Any[]) ?? []).map(mapOddsEvent).filter((e): e is OddsEvent => e !== null);
      const remaining = res.headers["x-requests-remaining"];
      return { events, remaining: remaining ? Number(remaining) : null };
    },
  };
}
