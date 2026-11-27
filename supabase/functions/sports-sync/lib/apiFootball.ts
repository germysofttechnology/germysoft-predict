/**
 * Adaptateur API-Football (v3) — https://www.api-football.com/documentation-v3
 * En-tête d'authentification : x-apisports-key. Les erreurs applicatives sont
 * renvoyées avec un statut 200 et un champ « errors » non vide.
 */
import { dateRange, qs, toInt } from "./http.ts";
import {
  ProviderError,
  type CompetitionCandidate,
  type CompetitionRef,
  type HistoryResult,
  type HttpClient,
  type MatchStatus,
  type NormalizedFixture,
  type NormalizedStanding,
  type SportsAdapter,
} from "./types.ts";

const BASE = "https://v3.football.api-sports.io";

const STATUS: Record<string, MatchStatus> = {
  TBD: "scheduled",
  NS: "scheduled",
  "1H": "live",
  HT: "live",
  "2H": "live",
  ET: "live",
  BT: "live",
  P: "live",
  SUSP: "live",
  INT: "live",
  LIVE: "live",
  FT: "finished",
  AET: "finished",
  PEN: "finished",
  AWD: "finished",
  WO: "finished",
  PST: "postponed",
  CANC: "cancelled",
  ABD: "abandoned",
};

// deno-lint-ignore no-explicit-any
type Any = any;

function checkErrors(body: Any) {
  const errors = body?.errors;
  const list = Array.isArray(errors) ? errors : errors && typeof errors === "object" ? Object.values(errors) : [];
  if (list.length) {
    const msg = list.map(String).join(" ; ");
    if (/request limit|too many requests|rate/i.test(msg)) throw new ProviderError(`API-Football : ${msg}`, "rate_limit");
    if (/token|key|application|subscription|access/i.test(msg)) throw new ProviderError(`API-Football : ${msg}`, "auth");
    throw new ProviderError(`API-Football : ${msg}`, "invalid_response");
  }
  if (!Array.isArray(body?.response)) throw new ProviderError("API-Football : réponse inattendue (champ « response » absent).", "invalid_response");
}

export function mapApiFootballFixture(item: Any, competitionCode: string): NormalizedFixture | null {
  const f = item?.fixture;
  const home = item?.teams?.home;
  const away = item?.teams?.away;
  if (!f?.id || !f?.date || !home?.id || !away?.id) return null;
  const status = STATUS[f?.status?.short] ?? "scheduled";
  return {
    external_id: String(f.id),
    competition_code: competitionCode,
    season: item?.league?.season != null ? String(item.league.season) : null,
    round: item?.league?.round ?? null,
    kickoff_at: new Date(f.date).toISOString(),
    status,
    home: { external_id: String(home.id), name: home.name, logo_url: home.logo ?? null },
    away: { external_id: String(away.id), name: away.name, logo_url: away.logo ?? null },
    home_score: toInt(item?.goals?.home),
    away_score: toInt(item?.goals?.away),
    ht_home_score: toInt(item?.score?.halftime?.home),
    ht_away_score: toInt(item?.score?.halftime?.away),
    venue: f?.venue?.name ?? null,
    elapsed: status === "live" ? toInt(f?.status?.elapsed) : null,
    live_phase: status === "live" ? (f?.status?.short ?? null) : null,
    // « fulltime » = score à 90 minutes (la prolongation et les tirs au but sont comptés à part)
    decided_in: DECIDED_IN[f?.status?.short] ?? null,
    regular_home_score: DECIDED_IN[f?.status?.short] ? toInt(item?.score?.fulltime?.home) : null,
    regular_away_score: DECIDED_IN[f?.status?.short] ? toInt(item?.score?.fulltime?.away) : null,
  };
}

const DECIDED_IN: Record<string, NormalizedFixture["decided_in"]> = { FT: "regular", AET: "extra_time", PEN: "penalties" };

export function mapApiFootballStandings(body: Any): { season: string; rows: NormalizedStanding[] } | null {
  const league = body?.response?.[0]?.league;
  if (!league?.standings) return null;
  const rows: NormalizedStanding[] = [];
  for (const group of league.standings as Any[][]) {
    for (const r of group) {
      if (!r?.team?.id) continue;
      rows.push({
        team: { external_id: String(r.team.id), name: r.team.name, logo_url: r.team.logo ?? null },
        position: toInt(r.rank),
        played: toInt(r.all?.played),
        won: toInt(r.all?.win),
        drawn: toInt(r.all?.draw),
        lost: toInt(r.all?.lose),
        goals_for: toInt(r.all?.goals?.for),
        goals_against: toInt(r.all?.goals?.against),
        points: toInt(r.points),
        form: r.form ?? null,
        group_name: group.length && league.standings.length > 1 ? String(r.group ?? "") : "",
      });
    }
  }
  return { season: String(league.season), rows };
}

export function apiFootballAdapter(http: HttpClient): SportsAdapter {
  const get = async (path: string, key: string) => {
    const res = await http(`${BASE}${path}`, { headers: { "x-apisports-key": key } });
    checkErrors(res.body);
    return res;
  };

  return {
    id: "api-football",
    secretName: "API_FOOTBALL_KEY",

    async health(key) {
      const res = await http(`${BASE}/status`, { headers: { "x-apisports-key": key } });
      const body = res.body as Any;
      const errors = body?.errors;
      const hasErrors = Array.isArray(errors) ? errors.length > 0 : errors && Object.keys(errors).length > 0;
      if (hasErrors) throw new ProviderError(`API-Football : ${Object.values(errors).join(" ; ")}`, "auth");
      const r = body?.response;
      const limit = toInt(r?.requests?.limit_day);
      const current = toInt(r?.requests?.current);
      return {
        ok: true,
        detail: `Offre ${r?.subscription?.plan ?? "inconnue"}${limit != null ? `, ${current ?? 0}/${limit} requêtes aujourd'hui` : ""}`,
        remaining: limit != null && current != null ? limit - current : null,
      };
    },

    async fixtures(key, competitions, from, to) {
      const byLeague = new Map(competitions.map((c) => [String(c.externalId), c.code]));
      const out: NormalizedFixture[] = [];
      // Une requête par jour couvre toutes les compétitions : économe en quota.
      for (const date of dateRange(from, to)) {
        const res = await get(`/fixtures?${qs({ date, timezone: "UTC" })}`, key);
        for (const item of (res.body as Any).response) {
          const code = byLeague.get(String(item?.league?.id));
          if (!code) continue;
          const f = mapApiFootballFixture(item, code);
          if (f) out.push(f);
        }
      }
      return out;
    },

    async live(key, competitions) {
      const byLeague = new Map(competitions.map((c) => [String(c.externalId), c.code]));
      // Une seule requête pour tous les matchs en cours, filtrés sur les compétitions suivies
      const res = await get(`/fixtures?${qs({ live: "all", timezone: "UTC" })}`, key);
      const out: NormalizedFixture[] = [];
      for (const item of (res.body as Any).response) {
        const code = byLeague.get(String(item?.league?.id));
        const f = code ? mapApiFootballFixture(item, code) : null;
        if (f) out.push(f);
      }
      return out;
    },

    async byIds(key, competitions, externalIds) {
      const byLeague = new Map(competitions.map((c) => [String(c.externalId), c.code]));
      const out: NormalizedFixture[] = [];
      // Jusqu'à 20 identifiants par requête (limite documentée)
      for (let i = 0; i < externalIds.length; i += 20) {
        const res = await get(`/fixtures?${qs({ ids: externalIds.slice(i, i + 20).join("-"), timezone: "UTC" })}`, key);
        for (const item of (res.body as Any).response) {
          const code = byLeague.get(String(item?.league?.id));
          const f = code ? mapApiFootballFixture(item, code) : null;
          if (f) out.push(f);
        }
      }
      return out;
    },

    async standings(key, competition: CompetitionRef) {
      const leagues = await get(`/leagues?${qs({ id: competition.externalId, current: "true" })}`, key);
      const season = (leagues.body as Any).response?.[0]?.seasons?.find((s: Any) => s.current)?.year;
      if (!season) return null;
      const res = await get(`/standings?${qs({ league: competition.externalId, season })}`, key);
      return mapApiFootballStandings(res.body);
    },

    async history(key, competition: CompetitionRef, seasons: number) {
      const leagues = await get(`/leagues?${qs({ id: competition.externalId, current: "true" })}`, key);
      const current = Number((leagues.body as Any).response?.[0]?.seasons?.find((s: Any) => s.current)?.year);
      if (!Number.isFinite(current)) return { fixtures: [], seasons: [] };
      const out: HistoryResult = { fixtures: [], seasons: [] };
      for (let year = current; year > current - seasons; year--) {
        try {
          const res = await get(`/fixtures?${qs({ league: competition.externalId, season: year, timezone: "UTC" })}`, key);
          const items = ((res.body as Any).response as Any[])
            .map((i) => mapApiFootballFixture(i, competition.code))
            .filter((f): f is NormalizedFixture => f != null);
          out.fixtures.push(...items);
          out.seasons.push({ season: String(year), count: items.length });
        } catch (e) {
          if (e instanceof ProviderError && e.kind === "rate_limit") throw e;
          out.seasons.push({ season: String(year), count: 0, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return out;
    },

    async searchCompetition(key, hint) {
      if (!hint.name) return [];
      const res = await get(`/leagues?${qs({ name: hint.name, country: hint.country })}`, key);
      return ((res.body as Any).response as Any[]).map<CompetitionCandidate>((r) => ({
        externalId: String(r.league?.id),
        name: r.league?.name ?? "",
        country: r.country?.name ?? null,
        type: r.league?.type ?? null,
      }));
    },
  };
}
