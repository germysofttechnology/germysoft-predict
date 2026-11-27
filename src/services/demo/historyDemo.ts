/**
 * Historique fictif de démonstration (Phase 9).
 *
 * Six semaines de rencontres inventées (mercredis et samedis), prédites par le
 * vrai moteur statistique sur l'historique fictif de chaque ligue, puis réglées
 * avec les mêmes règles que la base (settlement.ts) et mesurées avec le même
 * Performance Lab (performance.ts). Les résultats sont tirés au sort à partir de
 * la force « réelle » des équipes fictives : les chiffres sont réellement
 * calculés, mais aucun ne décrit un match réel. Aucune API n'est appelée.
 *
 * Le moteur est ajusté une fois par ligue, au lundi qui ouvre la fenêtre : les
 * prédictions d'une rencontre restent identiques pendant toute la semaine.
 */
import type { HistoryEntry, HistoryPrediction } from "@/types/history";
import type { OneXTwo } from "@/types/domain";
import type { AutopsyInput } from "@/lib/stats/autopsy";
import type { EvalRow, RawBacktest, ValueRow } from "@/lib/stats/performance";
import { closingLine, roundLikePostgres, settleSelection, type OddsObservation, type ScoreFacts } from "@/lib/stats/settlement";
import { DEFAULT_ALERT_SETTINGS, valueCandidates, valueFlags } from "@/lib/stats/valueBets";
import { hashSeed, mulberry32, normal, samplePoisson, type Rng } from "@/lib/stats/rng";
import { footballMarkets } from "@/lib/stats/poisson";
import { oddsWithMargin, removeMarginProportional } from "@/lib/stats/odds";
import { DEMO_LEAGUES, type DemoLeague, type DemoTeam } from "./catalog";
import { runDemoEngine, type DemoFixture } from "./engineDemo";

const WEEKS = 6;
const DEMO_BOOKMAKERS = ["Bookmaker A (démo)", "Bookmaker B (démo)", "Bookmaker C (démo)"];
const DAY = 86_400_000;
const PREDICTED_MARKETS = new Set(["FT_1X2", "DNB", "OU_1.5", "OU_2.5", "OU_3.5", "BTTS"]);

export interface DemoHistory {
  generatedFor: string;
  entries: HistoryEntry[];
  evalRows: EvalRow[];
  valueRows: ValueRow[];
  backtests: RawBacktest[];
  competitions: { id: string; name: string }[];
  autopsy: Map<string, AutopsyInput>;
}

let cache: { key: string; value: DemoHistory } | null = null;

const r5 = (x: number) => roundLikePostgres(x, 5);
const toVec = (p: OneXTwo) => [p.home, p.draw, p.away];
const fromVec = (v: number[]): OneXTwo => ({ home: v[0], draw: v[1], away: v[2] });

function mondayOf(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

function pairTeams(rng: Rng, teams: DemoTeam[], count: number): [DemoTeam, DemoTeam][] {
  const pool = [...teams].sort(() => rng() - 0.5);
  const pairs: [DemoTeam, DemoTeam][] = [];
  for (let i = 0; i + 1 < pool.length && pairs.length < count; i += 2) pairs.push([pool[i], pool[i + 1]]);
  return pairs;
}

const lambdas = (league: DemoLeague, home: DemoTeam, away: DemoTeam) => ({
  home: league.baseHome * home.attack * away.defense,
  away: league.baseAway * away.attack * home.defense,
});

function quote(rng: Rng, truth: OneXTwo, sd: number): number[] {
  const noisy = toVec(truth).map((p) => Math.max(0.03, p + normal(rng, 0, sd)));
  const s = noisy.reduce((a, b) => a + b, 0);
  return oddsWithMargin(
    noisy.map((p) => p / s),
    0.055,
  );
}

export function demoHistory(now: Date = new Date()): DemoHistory {
  const anchor = new Date(mondayOf(now).getTime() - WEEKS * 7 * DAY);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const key = `${anchor.toISOString()}|${today.toISOString()}`;
  if (cache?.key === key) return cache.value;

  // Journées : mercredis et samedis entre le lundi d'ancrage et hier
  const days: Date[] = [];
  for (let t = anchor.getTime(); t < today.getTime(); t += DAY) {
    const d = new Date(t);
    if (d.getDay() === 3 || d.getDay() === 6) days.push(d);
  }

  const entries: HistoryEntry[] = [];
  const evalRows: EvalRow[] = [];
  const valueRows: ValueRow[] = [];
  const backtests: RawBacktest[] = [];
  const autopsy = new Map<string, AutopsyInput>();
  let valueId = 1;

  for (const league of DEMO_LEAGUES) {
    const lid = league.competition.id;
    type Prepared = DemoFixture & {
      lam: { home: number; away: number };
      opening: number[] | null;
      closing: number[] | null;
      bookmaker: string;
      score: [number, number];
    };
    const prepared: Prepared[] = [];
    for (const d of days) {
      const dayKey = d.toISOString().slice(0, 10);
      const rng = mulberry32(hashSeed(`germysoft-history:${lid}:${dayKey}`));
      const pairs = pairTeams(rng, league.teams, 2 + Math.floor(rng() * 2));
      pairs.forEach(([home, away], idx) => {
        const [hh, mm] = league.slots[idx % league.slots.length].split(":").map(Number);
        const kickoff = new Date(d);
        kickoff.setHours(hh, mm, 0, 0);
        const lam = lambdas(league, home, away);
        const truth = footballMarkets(lam.home, lam.away);
        const truth1x2 = { home: truth.home, draw: truth.draw, away: truth.away };
        const hasOdds = rng() > 0.08;
        const opening = hasOdds ? quote(rng, truth1x2, 0.035) : null;
        const closing = hasOdds ? quote(rng, truth1x2, 0.015) : null;
        const bookmaker = DEMO_BOOKMAKERS[Math.floor(rng() * DEMO_BOOKMAKERS.length)];
        const quality = Math.round(lid === "civ-1" ? 38 + rng() * 30 : lid === "caf-cl" ? 50 + rng() * 30 : 62 + rng() * 33);
        const score: [number, number] = [samplePoisson(rng, lam.home), samplePoisson(rng, lam.away)];
        prepared.push({
          id: `hist-${dayKey}-${lid}-${home.id}-${away.id}`,
          kickoff,
          homeId: home.id,
          awayId: away.id,
          homeName: home.name,
          awayName: away.name,
          dataQuality: quality,
          odds: opening
            ? {
                bookmaker,
                home: opening[0],
                draw: opening[1],
                away: opening[2],
                observedAt: new Date(kickoff.getTime() - 30 * 3_600_000).toISOString(),
              }
            : null,
          lam,
          opening,
          closing,
          bookmaker,
          score,
        });
      });
    }
    if (!prepared.length) continue;

    // Vrai moteur, ajusté au lundi d'ancrage
    // Les probabilités viennent de la matrice des scores ; la simulation ne sert qu'au résumé, d'où moins de tirages ici
    const analyses = runDemoEngine(league, prepared, anchor, 1_000);
    let backtestDone = false;

    for (const f of prepared) {
      const a = analyses.get(f.id);
      if (!a) continue;
      if (!backtestDone && a.context?.validation) {
        const v = a.context.validation;
        backtests.push({
          competition_id: lid,
          name: league.competition.name,
          run_at: anchor.toISOString(),
          engine_version: a.engineVersion,
          validation: {
            available: true,
            passed: v.passed,
            method: v.method,
            scoredMatches: v.scoredMatches,
            from: v.from,
            to: v.to,
            ensemble: { logLoss: v.logLoss, brier: v.brier },
            baseline: { logLoss: v.baselineLogLoss, brier: v.baselineBrier },
            models: [],
            reliability: [],
          },
          history: [{ at: anchor.toISOString(), logLoss: v.logLoss, baselineLogLoss: v.baselineLogLoss, passed: v.passed }],
        });
        backtestDone = true;
      }
      if (a.status !== "published") continue;

      const recordedAt = new Date(f.kickoff.getTime() - 20 * 3_600_000).toISOString();
      const kickoffAt = f.kickoff.toISOString();
      const facts: ScoreFacts = {
        status: "finished",
        home: f.score[0],
        away: f.score[1],
        decidedIn: "regular",
        regularHome: f.score[0],
        regularAway: f.score[1],
        competitionKind: "league",
      };
      const observations: OddsObservation[] = [];
      if (f.opening && f.closing)
        (["home", "draw", "away"] as const).forEach((s, i) => {
          observations.push({
            market: "FT_1X2",
            selection: s,
            bookmaker: f.bookmaker,
            odds: f.opening![i],
            observedAt: new Date(f.kickoff.getTime() - 30 * 3_600_000).toISOString(),
            seq: i,
          });
          observations.push({
            market: "FT_1X2",
            selection: s,
            bookmaker: f.bookmaker,
            odds: f.closing![i],
            observedAt: new Date(f.kickoff.getTime() - 3_600_000).toISOString(),
            seq: 3 + i,
          });
        });
      const close = closingLine(observations, kickoffAt);
      const openFair = f.opening ? fromVec(removeMarginProportional(f.opening)) : null;
      const closeFair = f.closing ? fromVec(removeMarginProportional(f.closing)) : null;

      const predictions: HistoryPrediction[] = a.markets
        .filter((m) => PREDICTED_MARKETS.has(m.market))
        .map((m) => {
          const st = settleSelection(m.market, m.selection, facts);
          const cl = close.get(`${m.market}|${m.selection}`);
          const idx = ["home", "draw", "away"].indexOf(m.selection);
          const is1x2 = m.market === "FT_1X2" && f.opening != null;
          return {
            market: m.market,
            selection: m.selection,
            probability: r5(m.probability),
            status: st.status,
            oddsObserved: is1x2 ? f.opening![idx] : null,
            bookmaker: is1x2 ? f.bookmaker : null,
            marketProbability: is1x2 && openFair ? r5(toVec(openFair)[idx]) : null,
            closingOdds: cl?.odds ?? null,
            closingMarketProbability: cl?.marketProbability != null ? r5(cl.marketProbability) : null,
            note: st.note,
          };
        });
      const match = {
        id: f.id,
        kickoffAt,
        status: "finished",
        competition: { id: lid, name: league.competition.name },
        homeTeam: f.homeName,
        awayTeam: f.awayName,
        homeScore: f.score[0],
        awayScore: f.score[1],
        decidedIn: "regular" as const,
        regularHome: f.score[0],
        regularAway: f.score[1],
      };
      entries.push({ match, kind: "engine", recordedAt, versions: 1, dataQuality: f.dataQuality, engineVersion: a.engineVersion, predictions });
      for (const p of predictions)
        evalRows.push({
          matchId: f.id,
          kind: "engine",
          market: p.market,
          createdAt: recordedAt,
          selection: p.selection,
          probability: p.probability,
          status: p.status,
          closingMarketProbability: p.closingMarketProbability,
          kickoffAt,
          competitionId: lid,
        });

      // Value bets : détection à l'ouverture sur les seules cotes 1X2 fictives
      const matchValues: AutopsyInput["valueBets"] = [];
      if (f.opening) {
        const oddsRows = (["home", "draw", "away"] as const).map((s, i) => ({
          market: "FT_1X2",
          selection: s,
          bookmaker: f.bookmaker,
          odds: f.opening![i],
          observed_at: new Date(f.kickoff.getTime() - 30 * 3_600_000).toISOString(),
        }));
        for (const c of valueCandidates(a.markets, oddsRows, DEFAULT_ALERT_SETTINGS.valueMinEv)) {
          const st = settleSelection(c.market, c.selection, facts);
          const cl = close.get(`${c.market}|${c.selection}`);
          valueRows.push({
            id: valueId++,
            matchId: f.id,
            market: c.market,
            selection: c.selection,
            firstOdds: c.odds,
            firstExpectedValue: c.expectedValue,
            firstDetectedAt: recordedAt,
            result: st.status,
            closingOdds: cl?.odds ?? null,
            closingMarketProbability: cl?.marketProbability ?? null,
            flags: valueFlags(c, f.dataQuality, a.uncertainty?.level ?? null),
            kickoffAt,
            competitionId: lid,
          });
          matchValues.push({ market: c.market, selection: c.selection, firstOdds: c.odds, result: st.status });
        }
      }

      autopsy.set(f.id, {
        match: { ...match, competitionKind: "league" },
        kind: "engine",
        versions: [{ recordedAt, predictions }],
        engine: {
          expectedGoals: a.expectedGoals,
          topScores: a.topScores.map((s) => ({ home: s.home, away: s.away, probability: s.p })),
          scoreMatrix: a.scoreMatrix,
          uncertaintyLevel: a.uncertainty?.level ?? null,
          reasons: a.reasons,
        },
        dataQuality: f.dataQuality,
        odds: { opening: openFair, closing: closeFair },
        ai: [],
        valueBets: matchValues,
      });
    }
  }

  entries.sort((x, y) => (x.match.kickoffAt < y.match.kickoffAt ? 1 : x.match.kickoffAt > y.match.kickoffAt ? -1 : 0));
  const value: DemoHistory = {
    generatedFor: key,
    entries,
    evalRows,
    valueRows,
    backtests: backtests.sort((a, b) => a.name.localeCompare(b.name, "fr")),
    competitions: DEMO_LEAGUES.map((l) => ({ id: l.competition.id, name: l.competition.name })),
    autopsy,
  };
  cache = { key, value };
  return value;
}
