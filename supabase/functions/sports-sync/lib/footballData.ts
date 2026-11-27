/**
 * Adaptateur football-data.org (v4) — https://www.football-data.org/documentation/api
 * En-tête d'authentification : X-Auth-Token. Plage de dates limitée à 10 jours par requête.
 */
import { qs, toInt } from "./http.ts";
import {
  ProviderError,
  type CompetitionRef,
  type HistoryResult,
  type HttpClient,
  type MatchStatus,
  type NormalizedFixture,
  type NormalizedStanding,
  type SportsAdapter,
} from "./types.ts";

const BASE = "https://api.football-data.org/v4";

const STATUS: Record<string, MatchStatus> = {
  SCHEDULED: "scheduled",
  TIMED: "scheduled",
  IN_PLAY: "live",
  PAUSED: "live",
  LIVE: "live",
  FINISHED: "finished",
  AWARDED: "finished",
  POSTPONED: "postponed",
  SUSPENDED: "postponed",
  CANCELLED: "cancelled",
};

// deno-lint-ignore no-explicit-any
type Any = any;

export function mapFootballDataMatch(m: Any, competitionCode: string): NormalizedFixture | null {
  if (!m?.id || !m?.utcDate || !m?.homeTeam?.id || !m?.awayTeam?.id) return null;
  const team = (t: Any) => ({ external_id: String(t.id), name: t.name ?? t.shortName, short_name: t.tla ?? null, logo_url: t.crest ?? null });
  return {
    external_id: String(m.id),
    competition_code: competitionCode,
    season: m?.season?.startDate ? String(m.season.startDate).slice(0, 4) : null,
    round: m.matchday != null ? `Journée ${m.matchday}` : (m.stage ?? null),
    kickoff_at: new Date(m.utcDate).toISOString(),
    status: STATUS[m.status] ?? "scheduled",
    home: team(m.homeTeam),
    away: team(m.awayTeam),
    home_score: toInt(m?.score?.fullTime?.home),
    away_score: toInt(m?.score?.fullTime?.away),
    ht_home_score: toInt(m?.score?.halfTime?.home),
    ht_away_score: toInt(m?.score?.halfTime?.away),
    venue: m.venue ?? null,
    ...footballDataRegular(m),
  };
}

const DURATION: Record<string, NormalizedFixture["decided_in"]> = { REGULAR: "regular", EXTRA_TIME: "extra_time", PENALTY_SHOOTOUT: "penalties" };

/** « regularTime » n'est fourni que pour les matchs prolongés ; sinon le score final est celui du temps réglementaire. */
function footballDataRegular(m: Any): Pick<NormalizedFixture, "decided_in" | "regular_home_score" | "regular_away_score"> {
  if (m?.status !== "FINISHED") return { decided_in: null, regular_home_score: null, regular_away_score: null };
  const decided = DURATION[m?.score?.duration] ?? null;
  const src = decided === "regular" ? m?.score?.fullTime : decided ? m?.score?.regularTime : null;
  return { decided_in: decided, regular_home_score: toInt(src?.home), regular_away_score: toInt(src?.away) };
}

export function mapFootballDataStandings(body: Any): { season: string; rows: NormalizedStanding[] } | null {
  const tables = (body?.standings as Any[] | undefined)?.filter((s) => s.type === "TOTAL");
  if (!tables?.length) return null;
  const rows: NormalizedStanding[] = [];
  for (const t of tables) {
    for (const r of t.table ?? []) {
      if (!r?.team?.id) continue;
      rows.push({
        team: { external_id: String(r.team.id), name: r.team.name, short_name: r.team.tla ?? null, logo_url: r.team.crest ?? null },
        position: toInt(r.position),
        played: toInt(r.playedGames),
        won: toInt(r.won),
        drawn: toInt(r.draw),
        lost: toInt(r.lost),
        goals_for: toInt(r.goalsFor),
        goals_against: toInt(r.goalsAgainst),
        points: toInt(r.points),
        form: r.form ?? null,
        group_name: tables.length > 1 ? String(t.group ?? "") : "",
      });
    }
  }
  return { season: String(body?.season?.startDate ?? "").slice(0, 4), rows };
}

export function footballDataAdapter(http: HttpClient): SportsAdapter {
  const get = async (path: string, key: string) => {
    const res = await http(`${BASE}${path}`, { headers: { "X-Auth-Token": key } });
    if (res.status === 404) throw new ProviderError("football-data.org : ressource introuvable (404).", "not_supported");
    if (res.status >= 400) {
      const msg = (res.body as Any)?.message ?? `HTTP ${res.status}`;
      throw new ProviderError(`football-data.org : ${msg}`, "invalid_response");
    }
    return res;
  };

  return {
    id: "football-data",
    secretName: "FOOTBALL_DATA_TOKEN",

    async health(key) {
      const res = await get("/competitions", key);
      const count = ((res.body as Any)?.competitions ?? []).length;
      const remaining = res.headers["x-requests-available-minute"];
      return { ok: true, detail: `${count} compétitions accessibles avec cette clé`, remaining: remaining ? Number(remaining) : null };
    },

    async fixtures(key, competitions, from, to) {
      if (!competitions.length) return [];
      const codeOf = new Map(competitions.map((c) => [String(c.externalId), c.code]));
      const out: NormalizedFixture[] = [];
      // Fenêtres de 10 jours maximum
      const start = new Date(`${from}T00:00:00Z`);
      const end = new Date(`${to}T00:00:00Z`);
      while (start <= end) {
        const chunkEnd = new Date(Math.min(end.getTime(), start.getTime() + 9 * 86_400_000));
        const res = await get(
          `/matches?${qs({ dateFrom: start.toISOString().slice(0, 10), dateTo: chunkEnd.toISOString().slice(0, 10), competitions: [...codeOf.keys()].join(",") })}`,
          key,
        );
        for (const m of (res.body as Any)?.matches ?? []) {
          const code = codeOf.get(String(m?.competition?.code)) ?? codeOf.get(String(m?.competition?.id));
          if (!code) continue;
          const f = mapFootballDataMatch(m, code);
          if (f) out.push(f);
        }
        start.setTime(chunkEnd.getTime() + 86_400_000);
      }
      return out;
    },

    async history(key, competition: CompetitionRef, seasons: number) {
      const info = await get(`/competitions/${encodeURIComponent(competition.externalId)}`, key);
      const start = Number(String((info.body as Any)?.currentSeason?.startDate ?? "").slice(0, 4));
      if (!Number.isFinite(start) || start < 1900) return { fixtures: [], seasons: [] };
      const out: HistoryResult = { fixtures: [], seasons: [] };
      for (let year = start; year > start - seasons; year--) {
        try {
          const res = await get(`/competitions/${encodeURIComponent(competition.externalId)}/matches?${qs({ season: year })}`, key);
          const items = (((res.body as Any)?.matches ?? []) as Any[])
            .map((m) => mapFootballDataMatch(m, competition.code))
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

    async standings(key, competition: CompetitionRef) {
      const res = await get(`/competitions/${encodeURIComponent(competition.externalId)}/standings`, key);
      return mapFootballDataStandings(res.body);
    },

    async searchCompetition(key, hint) {
      if (!hint.code) return [];
      try {
        const res = await get(`/competitions/${encodeURIComponent(hint.code)}`, key);
        const c = res.body as Any;
        return c?.code ? [{ externalId: String(c.code), name: c.name, country: c.area?.name ?? null }] : [];
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "not_supported") return [];
        throw e;
      }
    },
  };
}
