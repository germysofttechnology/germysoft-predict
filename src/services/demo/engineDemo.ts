/**
 * Moteur statistique en mode DÉMONSTRATION.
 *
 * Le vrai moteur (le même code que l'Edge Function stats-engine) est exécuté
 * dans le navigateur sur un historique FICTIF, simulé à partir des forces des
 * équipes du catalogue de démonstration. Les probabilités affichées sont donc
 * réellement calculées et validées hors échantillon — mais sur des matchs
 * qui n'ont jamais eu lieu.
 */
import { DAY_MS, hashSeed } from "@engine/math.ts";
import { runEngine } from "@engine/pipeline.ts";
import { roundRobin, simulateLeague } from "@engine/simulate.ts";
import type { Fixture } from "@engine/types.ts";
import { buildOutputs, type OddsRow } from "@functions/stats-engine/lib/build.ts";
import { parseEngineOutput } from "@/services/data/engineView";
import type { EngineAnalysis } from "@/types/engine";
import type { OddsSnapshot } from "@/types/domain";
import type { DemoLeague } from "./catalog";

const SEASON_GAP_DAYS = 60;
const TARGET_HISTORY = 500;

export interface DemoFixture {
  id: string;
  kickoff: Date;
  homeId: string;
  awayId: string;
  homeName: string;
  awayName: string;
  dataQuality: number;
  odds: OddsSnapshot | null;
}

const cache = new Map<string, Map<string, EngineAnalysis>>();

export function runDemoEngine(league: DemoLeague, fixtures: DemoFixture[], day: Date, simulations = 10_000): Map<string, EngineAnalysis> {
  const dayStart = new Date(day);
  dayStart.setHours(0, 0, 0, 0);
  const key = `${league.competition.id}:${dayStart.toISOString()}:${simulations}:${fixtures.map((f) => f.id).join(",")}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const n = league.teams.length;
  const rounds = roundRobin(n).length;
  const seasons = Math.ceil(TARGET_HISTORY / (n * (n - 1)));
  // L'historique fictif se termine trois jours avant la journée affichée
  const spanDays = (seasons - 1) * (rounds * 7 + SEASON_GAP_DAYS) + (rounds - 1) * 7 + 3;
  const { matches } = simulateLeague({
    teams: league.teams.map((t) => ({ name: t.id, attack: t.attack, defence: t.defense })),
    seasons,
    start: dayStart.getTime() - spanDays * DAY_MS,
    base: league.baseAway,
    homeAdvantage: league.baseHome / league.baseAway,
    rho: -0.08,
    seed: hashSeed(`germysoft-demo-history:${league.competition.id}`),
    seasonGapDays: SEASON_GAP_DAYS,
  });

  const engineFixtures: Fixture[] = fixtures.map((f) => ({
    id: f.id,
    kickoff: f.kickoff.getTime(),
    home: f.homeId,
    away: f.awayId,
    homeName: f.homeName,
    awayName: f.awayName,
    dataQuality: f.dataQuality,
  }));
  const odds: OddsRow[] = fixtures.flatMap((f) =>
    f.odds
      ? (["home", "draw", "away"] as const).map((selection) => ({
          match_id: f.id,
          market: "FT_1X2",
          selection,
          bookmaker: f.odds!.bookmaker,
          odds: f.odds![selection],
          observed_at: f.odds!.observedAt,
        }))
      : [],
  );

  const result = runEngine({ history: matches, fixtures: engineFixtures, now: dayStart.getTime(), settings: { simulations } });
  const outputs = buildOutputs(result, engineFixtures, odds);
  const out = new Map<string, EngineAnalysis>();
  outputs.forEach((o) =>
    out.set(
      o.match_id,
      parseEngineOutput(
        { match_id: o.match_id, status: o.status, engine_version: result.engineVersion, created_at: result.generatedAt, payload: o.payload },
        true,
      ),
    ),
  );
  cache.set(key, out);
  return out;
}
