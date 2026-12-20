import { describe, expect, it } from "vitest";
import { apiFootballAdapter, mapApiFootballFixture, mapApiFootballStandings } from "./apiFootball.ts";
import { footballDataAdapter, mapFootballDataMatch, mapFootballDataStandings } from "./footballData.ts";
import { mapSportmonksFixture } from "./sportmonks.ts";
import { mapOddsEvent, theOddsApiAdapter } from "./theOddsApi.ts";
import { findMatch, teamSimilarity } from "./matching.ts";
import { pickExactCandidate } from "./hints.ts";
import { createHttpClient, dateRange } from "./http.ts";
import { ProviderError, type HttpClient } from "./types.ts";

const fake =
  (routes: Record<string, unknown>, status = 200): HttpClient =>
  async (url) => {
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) throw new Error(`route non simulée : ${url}`);
    return { status, headers: { "x-requests-remaining": "480" }, body: routes[key] };
  };

// Réponse au format documenté API-Football v3 (/fixtures)
const AF_FIXTURE = {
  fixture: { id: 1208021, date: "2026-11-21T15:00:00+00:00", status: { short: "FT" }, venue: { name: "Stade Félix Houphouët-Boigny" } },
  league: { id: 386, season: 2025, round: "Regular Season - 9" },
  teams: {
    home: { id: 9001, name: "ASEC Mimosas", logo: "https://media.api-sports.io/football/teams/9001.png" },
    away: { id: 9002, name: "Africa Sports", logo: null },
  },
  goals: { home: 2, away: 1 },
  score: { halftime: { home: 1, away: 0 } },
};

describe("API-Football", () => {
  it("normalise un match", () => {
    const f = mapApiFootballFixture(AF_FIXTURE, "civ-ligue-1")!;
    expect(f).toMatchObject({
      external_id: "1208021",
      competition_code: "civ-ligue-1",
      season: "2025",
      status: "finished",
      home_score: 2,
      ht_home_score: 1,
    });
    expect(f.kickoff_at).toBe("2026-11-21T15:00:00.000Z");
    expect(f.home.name).toBe("ASEC Mimosas");
  });

  it("filtre par compétitions suivies, une requête par jour", async () => {
    const calls: string[] = [];
    const http: HttpClient = async (url) => {
      calls.push(url);
      return { status: 200, headers: {}, body: { errors: [], response: [AF_FIXTURE, { ...AF_FIXTURE, league: { id: 999 } }] } };
    };
    const out = await apiFootballAdapter(http).fixtures(
      "k",
      [{ id: "c", code: "civ-ligue-1", name: "Ligue 1", country: null, externalId: "386" }],
      "2026-11-21",
      "2026-11-23",
    );
    expect(calls).toHaveLength(3);
    expect(out).toHaveLength(3);
    expect(calls[0]).toContain("date=2026-11-21");
  });

  it("matchs en cours : minute et phase, une seule requête filtrée sur les compétitions suivies", async () => {
    const calls: string[] = [];
    const liveItem = { ...AF_FIXTURE, fixture: { ...AF_FIXTURE.fixture, status: { short: "2H", elapsed: 67 } } };
    const other = { ...liveItem, league: { id: 999 }, fixture: { ...liveItem.fixture, id: 5 } };
    const http: HttpClient = async (url) => (calls.push(url), { status: 200, headers: {}, body: { errors: [], response: [liveItem, other] } });
    const out = await apiFootballAdapter(http).live!("k", [{ id: "c", code: "civ-ligue-1", name: "Ligue 1", country: "CI", externalId: "386" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("live=all");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ status: "live", elapsed: 67, live_phase: "2H" });
    expect(mapApiFootballFixture(AF_FIXTURE, "x")).toMatchObject({ elapsed: null, live_phase: null });
  });

  it("état de matchs précis : identifiants groupés par 20", async () => {
    const calls: string[] = [];
    const http: HttpClient = async (url) => (calls.push(url), { status: 200, headers: {}, body: { errors: [], response: [AF_FIXTURE] } });
    const ids = Array.from({ length: 25 }, (_, i) => String(i + 1));
    const out = await apiFootballAdapter(http).byIds!(
      "k",
      [{ id: "c", code: "civ-ligue-1", name: "Ligue 1", country: "CI", externalId: "386" }],
      ids,
    );
    expect(calls).toHaveLength(2);
    expect(decodeURIComponent(calls[0])).toContain("ids=1-2-3");
    expect(out[0].status).toBe("finished");
  });

  it("fin du match : temps réglementaire, prolongation, tirs au but", () => {
    expect(mapApiFootballFixture({ ...AF_FIXTURE, score: { ...AF_FIXTURE.score, fulltime: { home: 2, away: 1 } } }, "x")).toMatchObject({
      decided_in: "regular",
      regular_home_score: 2,
      regular_away_score: 1,
    });
    const aet = {
      ...AF_FIXTURE,
      fixture: { ...AF_FIXTURE.fixture, status: { short: "AET" } },
      goals: { home: 3, away: 2 },
      score: { halftime: { home: 1, away: 1 }, fulltime: { home: 2, away: 2 }, extratime: { home: 1, away: 0 } },
    };
    expect(mapApiFootballFixture(aet, "x")).toMatchObject({
      status: "finished",
      home_score: 3,
      decided_in: "extra_time",
      regular_home_score: 2,
      regular_away_score: 2,
    });
    const live = {
      ...AF_FIXTURE,
      fixture: { ...AF_FIXTURE.fixture, status: { short: "2H", elapsed: 70 } },
      score: { fulltime: { home: null, away: null } },
    };
    expect(mapApiFootballFixture(live, "x")).toMatchObject({ decided_in: null, regular_home_score: null });
  });

  it("transforme les erreurs applicatives (statut 200) en erreurs typées", async () => {
    const http = fake({ "/fixtures": { errors: { requests: "You have reached the request limit for the day" }, response: [] } });
    await expect(
      apiFootballAdapter(http).fixtures("k", [{ id: "c", code: "x", name: "x", country: null, externalId: "1" }], "2026-11-21", "2026-11-21"),
    ).rejects.toMatchObject({
      kind: "rate_limit",
    });
    const bad = fake({ "/status": { errors: { token: "Error/Missing application key." }, response: [] } });
    await expect(apiFootballAdapter(bad).health("k")).rejects.toMatchObject({ kind: "auth" });
  });

  it("lit le quota dans /status", async () => {
    const http = fake({ "/status": { errors: [], response: { subscription: { plan: "Free" }, requests: { current: 12, limit_day: 100 } } } });
    const h = await apiFootballAdapter(http).health("k");
    expect(h).toMatchObject({ ok: true, remaining: 88 });
  });

  it("normalise un classement", () => {
    const s = mapApiFootballStandings({
      response: [
        {
          league: {
            season: 2025,
            standings: [
              [
                {
                  rank: 1,
                  team: { id: 9001, name: "ASEC Mimosas" },
                  points: 21,
                  form: "WWDWW",
                  group: "Ligue 1",
                  all: { played: 9, win: 6, draw: 3, lose: 0, goals: { for: 15, against: 4 } },
                },
              ],
            ],
          },
        },
      ],
    })!;
    expect(s.season).toBe("2025");
    expect(s.rows[0]).toMatchObject({ position: 1, points: 21, played: 9, won: 6, goals_for: 15, group_name: "" });
  });

  it("recherche de compétition : ne retient qu'une correspondance exacte", async () => {
    const http = fake({
      "/leagues": {
        errors: [],
        response: [
          { league: { id: 386, name: "Ligue 1", type: "League" }, country: { name: "Ivory-Coast" } },
          { league: { id: 61, name: "Ligue 1", type: "League" }, country: { name: "France" } },
        ],
      },
    });
    const c = await apiFootballAdapter(http).searchCompetition("k", { name: "Ligue 1", country: "Ivory-Coast" });
    expect(pickExactCandidate(c, { name: "Ligue 1", country: "Ivory-Coast" })?.externalId).toBe("386");
    expect(pickExactCandidate(c, { name: "Ligue 1" })).toBeNull(); // ambigu : pas de correspondance automatique
  });
});

describe("Historique des saisons", () => {
  const comp = { id: "c", code: "civ-ligue-1", name: "Ligue 1", country: null, externalId: "386" };

  it("API-Football : saison en cours et précédente, saison refusée signalée sans être inventée", async () => {
    const calls: string[] = [];
    const http: HttpClient = async (url) => {
      calls.push(url);
      if (url.includes("/leagues"))
        return { status: 200, headers: {}, body: { errors: [], response: [{ seasons: [{ year: 2025, current: true }] }] } };
      if (url.includes("season=2025")) return { status: 200, headers: {}, body: { errors: [], response: [AF_FIXTURE, AF_FIXTURE] } };
      return {
        status: 200,
        headers: {},
        body: { errors: { plan: "Free plans do not have access to this season, try from 2021 to 2023." }, response: [] },
      };
    };
    const res = await apiFootballAdapter(http).history("k", comp, 2);
    expect(calls).toHaveLength(3);
    expect(res.fixtures).toHaveLength(2);
    expect(res.seasons[0]).toEqual({ season: "2025", count: 2 });
    expect(res.seasons[1].count).toBe(0);
    expect(res.seasons[1].error).toContain("Free plans");
  });

  it("API-Football : le quota atteint interrompt l'import", async () => {
    const http: HttpClient = async (url) =>
      url.includes("/leagues")
        ? { status: 200, headers: {}, body: { errors: [], response: [{ seasons: [{ year: 2025, current: true }] }] } }
        : { status: 200, headers: {}, body: { errors: { requests: "You have reached the request limit for the day" }, response: [] } };
    await expect(apiFootballAdapter(http).history("k", comp, 2)).rejects.toMatchObject({ kind: "rate_limit" });
  });

  it("football-data.org : saisons calculées depuis la saison en cours", async () => {
    const calls: string[] = [];
    const http: HttpClient = async (url) => {
      calls.push(url);
      if (url.endsWith("/competitions/PL")) return { status: 200, headers: {}, body: { currentSeason: { startDate: "2026-08-14" } } };
      return { status: 200, headers: {}, body: { matches: [] } };
    };
    const res = await footballDataAdapter(http).history("k", { ...comp, code: "eng-premier-league", externalId: "PL" }, 2);
    expect(calls.slice(1).map((u) => new URL(u).searchParams.get("season"))).toEqual(["2026", "2025"]);
    expect(res.seasons.map((s) => s.season)).toEqual(["2026", "2025"]);
  });
});

describe("football-data.org", () => {
  const M = {
    id: 537000,
    utcDate: "2026-11-22T14:00:00Z",
    status: "TIMED",
    matchday: 13,
    competition: { id: 2021, code: "PL" },
    season: { startDate: "2026-08-15" },
    homeTeam: { id: 57, name: "Arsenal FC", tla: "ARS", crest: "https://crests.football-data.org/57.png" },
    awayTeam: { id: 61, name: "Chelsea FC", tla: "CHE" },
    score: { fullTime: { home: null, away: null }, halfTime: { home: null, away: null } },
  };
  it("normalise un match", () => {
    expect(mapFootballDataMatch(M, "eng-premier-league")).toMatchObject({
      external_id: "537000",
      season: "2026",
      status: "scheduled",
      round: "Journée 13",
      home: { short_name: "ARS" },
    });
  });
  it("fin du match : regularTime pour les matchs prolongés, jamais deviné sinon", () => {
    const done = { ...M, status: "FINISHED", score: { duration: "REGULAR", fullTime: { home: 1, away: 0 }, halfTime: { home: 0, away: 0 } } };
    expect(mapFootballDataMatch(done, "x")).toMatchObject({ decided_in: "regular", regular_home_score: 1, regular_away_score: 0 });
    const pens = {
      ...M,
      status: "FINISHED",
      score: { duration: "PENALTY_SHOOTOUT", fullTime: { home: 5, away: 4 }, regularTime: { home: 1, away: 1 }, halfTime: {} },
    };
    expect(mapFootballDataMatch(pens, "x")).toMatchObject({ decided_in: "penalties", regular_home_score: 1, regular_away_score: 1 });
    expect(mapFootballDataMatch(M, "x")).toMatchObject({ decided_in: null, regular_home_score: null });
  });
  it("découpe les plages en fenêtres de 10 jours", async () => {
    const calls: string[] = [];
    const http: HttpClient = async (url) => (calls.push(url), { status: 200, headers: {}, body: { matches: [M] } });
    await footballDataAdapter(http).fixtures(
      "k",
      [{ id: "c", code: "eng-premier-league", name: "PL", country: null, externalId: "PL" }],
      "2026-11-01",
      "2026-11-25",
    );
    expect(calls).toHaveLength(3);
  });
  it("classement : tableau TOTAL uniquement", () => {
    const s = mapFootballDataStandings({
      season: { startDate: "2026-08-15" },
      standings: [
        {
          type: "TOTAL",
          table: [
            {
              position: 1,
              team: { id: 57, name: "Arsenal FC" },
              playedGames: 12,
              won: 9,
              draw: 2,
              lost: 1,
              points: 29,
              goalsFor: 25,
              goalsAgainst: 8,
              form: "W,W,D",
            },
          ],
        },
        { type: "HOME", table: [{ position: 1, team: { id: 57, name: "Arsenal FC" } }] },
      ],
    })!;
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]).toMatchObject({ points: 29, drawn: 2 });
  });
});

describe("Sportmonks", () => {
  it("normalise un match (participants, scores, état)", () => {
    const f = mapSportmonksFixture(
      {
        id: 19000001,
        league_id: 8,
        season_id: 25583,
        round_id: 339000,
        starting_at: "2026-11-22 16:30:00",
        starting_at_timestamp: 1795365000,
        state: { developer_name: "INPLAY_2ND_HALF" },
        venue: { name: "Anfield" },
        participants: [
          { id: 8, name: "Liverpool", short_code: "LIV", meta: { location: "home" } },
          { id: 9, name: "Manchester City", short_code: "MCI", meta: { location: "away" } },
        ],
        scores: [
          { description: "1ST_HALF", score: { goals: 1, participant: "home" } },
          { description: "CURRENT", score: { goals: 2, participant: "home" } },
          { description: "CURRENT", score: { goals: 1, participant: "away" } },
        ],
      },
      "eng-premier-league",
    )!;
    expect(f).toMatchObject({
      status: "live",
      home_score: 2,
      away_score: 1,
      ht_home_score: 1,
      ht_away_score: null,
      venue: "Anfield",
      decided_in: null,
    });
    expect(f.kickoff_at).toBe(new Date(1795365000 * 1000).toISOString());
  });
});

describe("The Odds API", () => {
  const EVENT = {
    id: "e912304de2b2ce35b473ce2ecd3d1502",
    sport_key: "soccer_epl",
    commence_time: "2026-11-22T14:00:00Z",
    home_team: "Arsenal",
    away_team: "Chelsea",
    bookmakers: [
      {
        key: "pinnacle",
        title: "Pinnacle",
        last_update: "2026-11-21T16:00:00Z",
        markets: [
          {
            key: "h2h",
            last_update: "2026-11-21T16:00:00Z",
            outcomes: [
              { name: "Arsenal", price: 1.95 },
              { name: "Chelsea", price: 3.9 },
              { name: "Draw", price: 3.6 },
            ],
          },
          {
            key: "totals",
            outcomes: [
              { name: "Over", price: 1.9, point: 2.5 },
              { name: "Under", price: 1.95, point: 2.5 },
              { name: "Over", price: 3.1, point: 3.75 },
            ],
          },
        ],
      },
    ],
  };
  it("convertit h2h et totaux dans nos marchés", () => {
    const e = mapOddsEvent(EVENT)!;
    expect(
      e.quotes
        .filter((q) => q.market === "FT_1X2")
        .map((q) => q.selection)
        .sort(),
    ).toEqual(["away", "draw", "home"]);
    expect(e.quotes.find((q) => q.market === "OU_2.5" && q.selection === "over")?.odds).toBe(1.9);
    expect(e.quotes.some((q) => q.line === 3.75)).toBe(false); // ligne non gérée ignorée
  });
  it("lit le quota restant", async () => {
    const r = await theOddsApiAdapter(fake({ "/odds": [EVENT] })).odds("k", "soccer_epl");
    expect(r.remaining).toBe(480);
    expect(r.events).toHaveLength(1);
  });
});

describe("Rapprochement des équipes", () => {
  it("similarité tolérante aux suffixes et accents", () => {
    expect(teamSimilarity("Arsenal FC", "Arsenal")).toBe(1);
    expect(teamSimilarity("Atlético Madrid", "Atletico Madrid")).toBe(1);
    expect(teamSimilarity("Wolverhampton Wanderers", "Wolverhampton")).toBeGreaterThanOrEqual(0.75);
    expect(teamSimilarity("Manchester United", "Manchester City")).toBeLessThan(0.5);
  });
  it("associe un événement au bon match et refuse un horaire trop éloigné", () => {
    const candidates = [
      { id: "m1", kickoff_at: "2026-11-22T14:00:00Z", home_name: "Arsenal FC", away_name: "Chelsea FC" },
      { id: "m2", kickoff_at: "2026-11-22T14:00:00Z", home_name: "Manchester United FC", away_name: "Everton FC" },
    ];
    expect(findMatch({ home_team: "Arsenal", away_team: "Chelsea", commence_time: "2026-11-22T14:00:00Z" }, candidates)?.match.id).toBe("m1");
    expect(findMatch({ home_team: "Manchester City", away_team: "Everton", commence_time: "2026-11-22T14:00:00Z" }, candidates)).toBeNull();
    expect(findMatch({ home_team: "Arsenal", away_team: "Chelsea", commence_time: "2026-11-23T14:00:00Z" }, candidates)).toBeNull();
  });
});

describe("Client HTTP", () => {
  it("ne retente pas une erreur d'authentification et classe le 429", async () => {
    let n = 0;
    const http401 = createHttpClient({ retries: 2, fetchImpl: (async () => (n++, new Response("{}", { status: 401 }))) as typeof fetch });
    await expect(http401("https://x")).rejects.toBeInstanceOf(ProviderError);
    expect(n).toBe(1);
    const http429 = createHttpClient({ fetchImpl: (async () => new Response("{}", { status: 429 })) as typeof fetch });
    await expect(http429("https://x")).rejects.toMatchObject({ kind: "rate_limit" });
  });
  it("retente une erreur 5xx puis réussit", async () => {
    let n = 0;
    const http = createHttpClient({
      retries: 2,
      fetchImpl: (async () => (++n < 2 ? new Response("", { status: 503 }) : new Response('{"ok":1}', { status: 200 }))) as typeof fetch,
    });
    expect((await http("https://x")).body).toEqual({ ok: 1 });
    expect(n).toBe(2);
  });
  it("dateRange inclusif", () => {
    expect(dateRange("2026-11-30", "2026-12-02")).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
  });
});
