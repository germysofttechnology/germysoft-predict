/**
 * Générateur de journée de DÉMONSTRATION.
 *
 * Les données sont fictives mais cohérentes : les probabilités ne sont pas
 * tirées au hasard, elles sont CALCULÉES par le vrai moteur statistique
 * (Poisson bayésien, Dixon-Coles, Elo, validation, calibration, Monte-Carlo)
 * sur un historique fictif, puis comparées à des cotes simulées avec une
 * marge bookmaker réaliste. Les valeurs « IA » de démonstration sont des
 * perturbations de l'estimation statistique : aucun fournisseur d'IA n'est
 * appelé en mode démo.
 */
import { footballMarkets } from "@/lib/stats/poisson";
import { formatOdds } from "@/lib/format";
import { bookmakerMargin, oddsWithMargin, removeMarginProportional } from "@/lib/stats/odds";
import { argmax, brierScore, mean } from "@/lib/stats/metrics";
import { computeConsensus } from "@/lib/stats/consensus";
import { consensusSummary } from "@/services/data/consensusView";
import { demoAiAnalyses } from "./aiDemo";
import type { ConsensusInput } from "@/types/consensus";
import { between, hashSeed, mulberry32, normal, samplePoisson, type Rng } from "@/lib/stats/rng";
import {
  type AnalysisRun,
  type AppNotification,
  type DashboardData,
  type DataField,
  type DataQuality,
  type MatchInsight,
  type ModelEstimate1X2,
  type ModelSource,
  type OddsAlert,
  type OddsSnapshot,
  type OneXTwo,
  type PerformancePoint,
  type Selection1X2,
  SELECTION_LABELS,
} from "@/types/domain";
import { DEMO_LEAGUES, type DemoLeague, type DemoTeam } from "./catalog";
import { runDemoEngine } from "./engineDemo";
import { bestValueFromEngine, engineNote, statsFromEngine } from "@/services/data/engineView";

const SELECTIONS: Selection1X2[] = ["home", "draw", "away"];
const DEMO_BOOKMAKERS = ["Bookmaker A (démo)", "Bookmaker B (démo)", "Bookmaker C (démo)"];

const FIELD_AVAILABILITY: Record<DataField, number> = {
  classement: 1,
  forme: 0.97,
  cotes: 0.95,
  confrontations: 0.85,
  domicile_exterieur: 0.9,
  statistiques_avancees: 0.7,
  blessures: 0.6,
  compositions: 0.4,
};

const FIELD_WEIGHT: Record<DataField, number> = {
  classement: 15,
  forme: 15,
  cotes: 15,
  confrontations: 10,
  domicile_exterieur: 12,
  statistiques_avancees: 11,
  blessures: 12,
  compositions: 10,
};

const toVec = (p: OneXTwo) => [p.home, p.draw, p.away];
const fromVec = (v: number[]): OneXTwo => ({ home: v[0], draw: v[1], away: v[2] });
const normalize = (v: number[]) => {
  const s = v.reduce((a, b) => a + b, 0);
  return v.map((x) => x / s);
};

function perturb(rng: Rng, probs: OneXTwo, sd: number): OneXTwo {
  return fromVec(normalize(toVec(probs).map((p) => Math.max(0.02, p + normal(rng, 0, sd)))));
}

function lambdas(league: DemoLeague, home: DemoTeam, away: DemoTeam) {
  return {
    home: league.baseHome * home.attack * away.defense,
    away: league.baseAway * away.attack * home.defense,
  };
}

function dataQualityFor(rng: Rng, league: DemoLeague, syncAt: string): DataQuality {
  // Les championnats africains ont, en démo, une couverture plus faible (réaliste)
  const penalty = league.competition.country === "Côte d'Ivoire" ? 0.25 : league.competition.id === "caf-cl" ? 0.12 : 0;
  const available: DataField[] = [];
  const missing: DataField[] = [];
  (Object.keys(FIELD_AVAILABILITY) as DataField[]).forEach((f) => {
    const p = FIELD_AVAILABILITY[f] - (f === "classement" || f === "forme" ? 0 : penalty);
    (rng() < p ? available : missing).push(f);
  });
  const total = Object.values(FIELD_WEIGHT).reduce((a, b) => a + b, 0);
  const score = Math.round((available.reduce((s, f) => s + FIELD_WEIGHT[f], 0) / total) * 100);
  return { score, available, missing, lastSyncAt: syncAt };
}

function pairTeams(rng: Rng, teams: DemoTeam[], count: number): [DemoTeam, DemoTeam][] {
  const pool = [...teams].sort(() => rng() - 0.5);
  const pairs: [DemoTeam, DemoTeam][] = [];
  for (let i = 0; i + 1 < pool.length && pairs.length < count; i += 2) pairs.push([pool[i], pool[i + 1]]);
  return pairs;
}

function atTime(day: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date(day);
  d.setHours(h, m, 0, 0);
  return d;
}

const iso = (d: Date) => d.toISOString();
const minutesBefore = (d: Date, min: number) => new Date(d.getTime() - min * 60_000);

export interface DemoDay {
  dashboard: DashboardData;
  notifications: AppNotification[];
}

export function generateDemoDay(day: Date, now: Date = new Date()): DemoDay {
  const dayKey = day.toISOString().slice(0, 10);
  const rng = mulberry32(hashSeed(`germysoft-predict:${dayKey}`));
  const lastSync = minutesBefore(now, 7 + Math.floor(rng() * 10));

  const insights: MatchInsight[] = [];

  for (const league of DEMO_LEAGUES) {
    const count = Math.min(league.slots.length, 2 + Math.floor(rng() * 3));
    const pairs = pairTeams(rng, league.teams, count);

    // 1. Contexte de chaque rencontre : horaire, qualité des données, cotes simulées
    const prepared = pairs.map(([home, away], idx) => {
      const kickoff = atTime(day, league.slots[idx % league.slots.length]);
      const lam = lambdas(league, home, away);
      const trueMarkets = footballMarkets(lam.home, lam.away);
      const dq = dataQualityFor(rng, league, iso(lastSync));

      // Marché : probabilités « vraies » + bruit, puis marge bookmaker
      const marketTrue = perturb(rng, trueMarkets, 0.022);
      const margin = between(rng, 0.045, 0.075);
      const oddsVec = oddsWithMargin(toVec(marketTrue), margin);
      const hasOdds = dq.available.includes("cotes");
      const bookmaker = DEMO_BOOKMAKERS[Math.floor(rng() * DEMO_BOOKMAKERS.length)];
      const odds: OddsSnapshot | null = hasOdds
        ? { bookmaker, home: oddsVec[0], draw: oddsVec[1], away: oddsVec[2], observedAt: iso(lastSync) }
        : null;

      // Cotes d'ouverture : certaines rencontres ont bougé
      let openingOdds: OddsSnapshot | null = null;
      if (odds) {
        const moved = rng() < 0.35;
        const drift = moved ? normal(rng, 0, 0.08) : normal(rng, 0, 0.015);
        const target = Math.floor(rng() * 3);
        const openVec = oddsVec.map((o, i) => Math.max(1.01, Math.round(o * (1 + (i === target ? drift : -drift / 3)) * 100) / 100));
        openingOdds = { ...odds, home: openVec[0], draw: openVec[1], away: openVec[2], observedAt: iso(minutesBefore(kickoff, 60 * 30)) };
      }
      const id = `demo-${dayKey}-${league.competition.id}-${home.id}-${away.id}`;
      // Comparateur : deux autres bookmakers fictifs, marges décalées de façon déterministe (sans tirage supplémentaire)
      const bookOdds: OddsSnapshot[] = hasOdds
        ? [
            odds!,
            ...[-0.009, 0.008].map((offset, i) => {
              const v = oddsWithMargin(toVec(marketTrue), margin + offset);
              return { bookmaker: DEMO_BOOKMAKERS.filter((b) => b !== bookmaker)[i], home: v[0], draw: v[1], away: v[2], observedAt: iso(lastSync) };
            }),
          ]
        : [];
      return { id, home, away, kickoff, dq, odds, bookOdds, openingOdds };
    });

    // 2. Moteur statistique réel, exécuté sur l'historique fictif de la ligue
    const analyses = runDemoEngine(
      league,
      prepared.map((p) => ({
        id: p.id,
        kickoff: p.kickoff,
        homeId: p.home.id,
        awayId: p.away.id,
        homeName: p.home.name,
        awayName: p.away.name,
        dataQuality: p.dq.score,
        odds: p.odds,
      })),
      day,
    );

    // 3. Estimations « IA » de démonstration et consensus
    prepared.forEach(({ id, home, away, kickoff, dq, odds, bookOdds, openingOdds }) => {
      const analysis = analyses.get(id) ?? null;
      const stats = statsFromEngine(analysis);
      const statsProbs = stats?.probabilities ?? null;
      const createdAt = iso(minutesBefore(now, 30 + Math.floor(rng() * 300)));

      // Perturbations de l'estimation statistique (fictives — aucune API appelée)
      const disagreementBoost = rng() < 0.25 ? 0.06 : 0.03;
      const aiEstimates: ModelEstimate1X2[] = statsProbs
        ? (["openai", "anthropic", "deepseek"] as ModelSource[]).map((source) => ({
            source,
            probabilities: perturb(rng, statsProbs, disagreementBoost),
            modelVersion: "démo",
            createdAt,
          }))
        : [];

      const marketProbabilities: OneXTwo | null = odds ? fromVec(removeMarginProportional([odds.home, odds.draw, odds.away])) : null;

      // Statut selon l'heure courante
      const elapsedMin = (now.getTime() - kickoff.getTime()) / 60_000;
      const status = elapsedMin < 0 ? "scheduled" : elapsedMin < 110 ? "live" : "finished";

      const insight: MatchInsight = {
        match: {
          id,
          sport: "football",
          competitionId: league.competition.id,
          kickoff: iso(kickoff),
          home: { id: home.id, name: home.name, shortName: home.shortName },
          away: { id: away.id, name: away.name, shortName: away.shortName },
          status,
          dataQuality: dq,
        },
        competition: league.competition,
        stats,
        statsNote: stats ? undefined : engineNote(analysis, "Données insuffisantes pour le moteur statistique."),
        engine: analysis,
        aiEstimates,
        consensus: null,
        odds,
        bookOdds,
        openingOdds,
        marketProbabilities,
        bookmakerMargin: odds ? bookmakerMargin([odds.home, odds.draw, odds.away]) : null,
        bestValue: bestValueFromEngine(analysis),
      };

      // Consensus calculé par le vrai algorithme ; aucun historique réglé en démo : poids égaux
      if (aiEstimates.length) {
        const ai = demoAiAnalyses(insight);
        const inputs: ConsensusInput[] = [
          ...(stats && analysis
            ? [
                {
                  source: "germysoft-stats" as ModelSource,
                  probabilities: stats.probabilities,
                  over25: stats.over25,
                  bttsYes: stats.bttsYes,
                  at: analysis.generatedAt,
                  model: analysis.engineVersion,
                  factors: [],
                },
              ]
            : []),
          ...(["openai", "anthropic", "deepseek"] as const).flatMap((p) => {
            const r = ai.providers[p].success;
            return r?.analysis
              ? [
                  {
                    source: p as ModelSource,
                    probabilities: r.analysis.probabilities,
                    over25: r.analysis.over25,
                    bttsYes: r.analysis.bttsYes,
                    at: r.createdAt,
                    model: r.model,
                    factors: r.analysis.keyFactors,
                  },
                ]
              : [];
          }),
        ];
        const detail = computeConsensus(inputs, [], { engineUncertainty: analysis?.uncertainty?.level ?? null, market: marketProbabilities });
        insight.consensusDetail = { ...detail, createdAt };
        insight.consensus = consensusSummary(detail);
      }
      insights.push(insight);
    });
  }

  insights.sort((a, b) => a.match.kickoff.localeCompare(b.match.kickoff));

  // ── Alertes de variation de cotes ────────────────────────────────
  const oddsAlerts: OddsAlert[] = [];
  insights.forEach((ins) => {
    if (!ins.odds || !ins.openingOdds) return;
    SELECTIONS.forEach((s) => {
      const from = ins.openingOdds![s];
      const to = ins.odds![s];
      const changePct = ((to - from) / from) * 100;
      if (Math.abs(changePct) >= 5) {
        oddsAlerts.push({
          id: `${ins.match.id}-${s}`,
          matchId: ins.match.id,
          label: `${ins.match.home.name} – ${ins.match.away.name}`,
          selection: s,
          from,
          to,
          changePct,
          observedAt: ins.odds!.observedAt,
        });
      }
    });
  });
  oddsAlerts.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));

  // ── Analyses récentes ───────────────────────────────────────────
  const recentAnalyses: AnalysisRun[] = insights
    .filter((i) => i.stats)
    .map((ins, idx) => {
      const r = rng();
      const status: AnalysisRun["status"] = ins.match.status !== "scheduled" ? "done" : r < 0.62 ? "done" : r < 0.82 ? "running" : "queued";
      return {
        id: `run-${ins.match.id}`,
        matchId: ins.match.id,
        label: `${ins.match.home.name} – ${ins.match.away.name}`,
        competition: ins.competition.name,
        status,
        models: ["germysoft-stats", "openai", "anthropic", "deepseek"] as ModelSource[],
        createdAt: iso(minutesBefore(now, status === "done" ? 20 + idx * 9 : status === "running" ? 2 + (idx % 5) : 0)),
        durationSec: status === "done" ? Math.round(between(rng, 18, 75)) : null,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // ── Répartition par compétition ─────────────────────────────────
  const byCompetition = DEMO_LEAGUES.map((l) => ({
    competition: l.competition,
    predictions: insights.filter((i) => i.competition.id === l.competition.id && i.stats).length * 3, // 1X2, O/U 2.5, BTTS
    matches: insights.filter((i) => i.competition.id === l.competition.id).length,
  }))
    .filter((c) => c.predictions > 0)
    .sort((a, b) => b.predictions - a.predictions);

  // ── Qualité des données ─────────────────────────────────────────
  const fields = Object.keys(FIELD_AVAILABILITY) as DataField[];
  const coverage = fields
    .map((field) => ({
      field,
      coverage: insights.filter((i) => i.match.dataQuality.available.includes(field)).length / Math.max(1, insights.length),
    }))
    .sort((a, b) => b.coverage - a.coverage);

  const withStats = insights.filter((i) => i.stats);

  const dashboard: DashboardData = {
    generatedAt: iso(now),
    summary: {
      matchesToday: insights.length,
      matchesAnalyzed: recentAnalyses.filter((a) => a.status === "done").length,
      predictionsAvailable: withStats.length * 3,
      valueBets: insights.filter((i) => i.bestValue && i.match.status === "scheduled").length,
      analysesRunning: recentAnalyses.filter((a) => a.status === "running").length,
    },
    insights,
    byCompetition,
    performance: backtestDemo(dayKey, now),
    oddsAlerts,
    recentAnalyses,
    dataQuality: {
      averageScore: Math.round(mean(insights.map((i) => i.match.dataQuality.score))),
      coverage,
      lastSyncAt: iso(lastSync),
    },
  };

  const notifications: AppNotification[] = [
    ...oddsAlerts.slice(0, 3).map((a, i) => ({
      id: `n-odds-${a.id}`,
      title: `Cote en ${a.changePct < 0 ? "baisse" : "hausse"} : ${SELECTION_LABELS[a.selection].toLowerCase()}`,
      body: `${a.label} : ${formatOdds(a.from)} à ${formatOdds(a.to)}`,
      createdAt: iso(minutesBefore(now, 5 + i * 14)),
      kind: "odds" as const,
      read: false,
    })),
    ...recentAnalyses
      .filter((a) => a.status === "done")
      .slice(0, 2)
      .map((a) => ({
        id: `n-run-${a.id}`,
        title: "Analyse terminée",
        body: a.label,
        createdAt: a.createdAt,
        kind: "analysis" as const,
        read: true,
      })),
  ];

  return { dashboard, notifications };
}

/**
 * Backtest de démonstration : 12 semaines de matchs simulés.
 * Les résultats sont tirés selon les forces « vraies » ; le modèle et le
 * marché n'en ont qu'une estimation bruitée. Le score de Brier affiché est
 * donc réellement calculé — mais sur des matchs fictifs.
 */
function backtestDemo(dayKey: string, now: Date): PerformancePoint[] {
  const rng = mulberry32(hashSeed(`germysoft-backtest:${dayKey}`));
  const points: PerformancePoint[] = [];
  for (let w = 11; w >= 0; w--) {
    const weekStart = new Date(now.getTime() - (w * 7 + 6) * 86_400_000);
    const n = 36 + Math.floor(rng() * 14);
    const bm: number[] = [];
    const bk: number[] = [];
    let correct = 0;
    for (let k = 0; k < n; k++) {
      const league = DEMO_LEAGUES[Math.floor(rng() * DEMO_LEAGUES.length)];
      const [home, away] = pairTeams(rng, league.teams, 1)[0];
      const lam = lambdas(league, home, away);
      const gh = samplePoisson(rng, lam.home);
      const ga = samplePoisson(rng, lam.away);
      const outcome = gh > ga ? 0 : gh === ga ? 1 : 2;
      const model = footballMarkets(lam.home * Math.exp(normal(rng, 0, 0.09)), lam.away * Math.exp(normal(rng, 0, 0.09)));
      const market = perturb(rng, footballMarkets(lam.home, lam.away), 0.022);
      const mv = [model.home, model.draw, model.away];
      bm.push(brierScore(mv, outcome));
      bk.push(brierScore(toVec(market), outcome));
      if (argmax(mv) === outcome) correct++;
    }
    points.push({
      period: weekStart.toLocaleDateString("fr-FR", { day: "numeric", month: "short" }),
      brierModel: mean(bm),
      brierMarket: mean(bk),
      accuracy: correct / n,
      sampleSize: n,
    });
  }
  return points;
}
