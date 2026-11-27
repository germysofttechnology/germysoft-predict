/**
 * Adaptateur Sportmonks Football (v3) — https://docs.sportmonks.com/football
 * Authentification par en-tête Authorization. Les classements ne sont pas
 * encore pris en charge par cet adaptateur (structure par saison spécifique).
 */
import { qs, toInt } from "./http.ts";
import {
  type CompetitionRef,
  type HistoryResult,
  ProviderError,
  type HttpClient,
  type MatchStatus,
  type NormalizedFixture,
  type SportsAdapter,
} from "./types.ts";

const BASE = "https://api.sportmonks.com/v3/football";

const STATUS: Record<string, MatchStatus> = {
  NS: "scheduled",
  TBA: "scheduled",
  INPLAY_1ST_HALF: "live",
  HT: "live",
  INPLAY_2ND_HALF: "live",
  BREAK: "live",
  INPLAY_ET: "live",
  EXTRA_TIME_BREAK: "live",
  INPLAY_PENALTIES: "live",
  PEN_BREAK: "live",
  FT: "finished",
  AET: "finished",
  FT_PEN: "finished",
  AWARDED: "finished",
  WO: "finished",
  POSTPONED: "postponed",
  DELAYED: "postponed",
  CANCELLED: "cancelled",
  ABANDONED: "abandoned",
  INTERRUPTED: "abandoned",
  SUSPENDED: "abandoned",
};

// deno-lint-ignore no-explicit-any
type Any = any;

function score(scores: Any[] | undefined, description: string, side: "home" | "away"): number | null {
  const s = scores?.find((x) => x?.description === description && x?.score?.participant === side);
  return toInt(s?.score?.goals);
}

export function mapSportmonksFixture(f: Any, competitionCode: string): NormalizedFixture | null {
  const home = f?.participants?.find((p: Any) => p?.meta?.location === "home");
  const away = f?.participants?.find((p: Any) => p?.meta?.location === "away");
  if (!f?.id || !home?.id || !away?.id || (!f?.starting_at_timestamp && !f?.starting_at)) return null;
  const kickoff = f.starting_at_timestamp ? new Date(f.starting_at_timestamp * 1000) : new Date(`${String(f.starting_at).replace(" ", "T")}Z`);
  const state = f?.state?.developer_name ?? f?.state?.state;
  return {
    external_id: String(f.id),
    competition_code: competitionCode,
    season: f.season_id != null ? String(f.season_id) : null,
    round: f.round_id != null ? String(f.round_id) : null,
    kickoff_at: kickoff.toISOString(),
    status: STATUS[state] ?? "scheduled",
    home: { external_id: String(home.id), name: home.name, short_name: home.short_code ?? null, logo_url: home.image_path ?? null },
    away: { external_id: String(away.id), name: away.name, short_name: away.short_code ?? null, logo_url: away.image_path ?? null },
    home_score: score(f.scores, "CURRENT", "home"),
    away_score: score(f.scores, "CURRENT", "away"),
    ht_home_score: score(f.scores, "1ST_HALF", "home"),
    ht_away_score: score(f.scores, "1ST_HALF", "away"),
    venue: f?.venue?.name ?? null,
    // Le score à 90 minutes des matchs prolongés n'est pas lu (format non garanti) : ces rencontres restent « non réglées »
    decided_in: SM_DECIDED[state] ?? null,
    regular_home_score: SM_DECIDED[state] === "regular" ? score(f.scores, "CURRENT", "home") : null,
    regular_away_score: SM_DECIDED[state] === "regular" ? score(f.scores, "CURRENT", "away") : null,
  };
}

const SM_DECIDED: Record<string, NormalizedFixture["decided_in"]> = { FT: "regular", AET: "extra_time", FT_PEN: "penalties" };

export function sportmonksAdapter(http: HttpClient): SportsAdapter {
  const get = async (path: string, key: string) => {
    const res = await http(`${BASE}${path}`, { headers: { Authorization: key } });
    if (res.status >= 400) {
      const msg = (res.body as Any)?.message ?? `HTTP ${res.status}`;
      throw new ProviderError(`Sportmonks : ${msg}`, res.status === 404 ? "not_supported" : "invalid_response");
    }
    return res;
  };

  const adapter: SportsAdapter = {
    id: "sportmonks",
    secretName: "SPORTMONKS_TOKEN",

    async health(key) {
      const res = await get(`/leagues?${qs({ per_page: 1 })}`, key);
      const remaining = (res.body as Any)?.rate_limit?.remaining;
      return { ok: true, detail: "Clé acceptée par Sportmonks", remaining: toInt(remaining) };
    },

    async fixtures(key, competitions, from, to) {
      if (!competitions.length) return [];
      const codeOf = new Map(competitions.map((c) => [String(c.externalId), c.code]));
      const out: NormalizedFixture[] = [];
      let page = 1;
      for (;;) {
        const res = await get(
          `/fixtures/between/${from}/${to}?${qs({
            include: "participants;scores;state;venue",
            filters: `fixtureLeagues:${[...codeOf.keys()].join(",")}`,
            per_page: 50,
            page,
          })}`,
          key,
        );
        const body = res.body as Any;
        for (const f of body?.data ?? []) {
          const code = codeOf.get(String(f?.league_id));
          if (!code) continue;
          const n = mapSportmonksFixture(f, code);
          if (n) out.push(n);
        }
        if (!body?.pagination?.has_more || page >= 20) break;
        page++;
      }
      return out;
    },

    async history(key, competition: CompetitionRef, seasons: number) {
      // Fenêtres de 90 jours sur la période demandée (environ 365 jours par saison)
      const out: HistoryResult = { fixtures: [], seasons: [] };
      const end = new Date();
      const start = new Date(end.getTime() - seasons * 365 * 86_400_000);
      let count = 0;
      for (let from = start; from < end; from = new Date(from.getTime() + 90 * 86_400_000)) {
        const to = new Date(Math.min(end.getTime(), from.getTime() + 89 * 86_400_000));
        const chunk = await adapter.fixtures(key, [competition], from.toISOString().slice(0, 10), to.toISOString().slice(0, 10));
        out.fixtures.push(...chunk);
        count += chunk.length;
      }
      out.seasons.push({ season: `${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)}`, count });
      return out;
    },

    async standings() {
      return null;
    },

    async searchCompetition(key, hint) {
      if (!hint.name) return [];
      const res = await get(`/leagues/search/${encodeURIComponent(hint.name)}?${qs({ include: "country" })}`, key);
      return ((res.body as Any)?.data ?? []).map((l: Any) => ({ externalId: String(l.id), name: l.name, country: l.country?.name ?? null }));
    },
  };
  return adapter;
}
