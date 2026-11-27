import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { COMPETITIONS, PERF_DATASET, REGULAR_CASES, SELECTION_CASES } from "../../../supabase/tests/performance_vectors.src";
import {
  aggregatePerformance,
  finalizePerformance,
  meanEstimate,
  naiveScores,
  verdictFromDelta,
  weekKey,
  wilson,
  type EvalRow,
  type RawPerformance,
  type ValueRow,
} from "./performance";
import { closingLine, regularScore, roundLikePostgres, selectionWon, settleSelection, type ScoreFacts } from "./settlement";

const VECTORS = new URL("../../../supabase/tests/performance_vectors.json", import.meta.url);

/** Règlement et agrégation de référence du jeu de parité (ce que la base doit reproduire). */
function referenceResults() {
  const { matches, sets, odds, values } = PERF_DATASET;
  const byKey = new Map(matches.map((m) => [m.key, m]));
  const facts = (key: string): ScoreFacts => {
    const m = byKey.get(key)!;
    return { ...m, competitionKind: COMPETITIONS[m.competition].kind };
  };
  const closing = new Map(
    matches.map((m) => [
      m.key,
      closingLine(
        odds.filter((o) => o.match === m.key).map((o, seq) => ({ ...o, seq })),
        m.kickoffAt,
      ),
    ]),
  );
  const setTime = (order: number) => new Date(Date.UTC(2025, 11, 1) + order * 1000).toISOString();

  const settledRows = sets.map((s) =>
    s.rows.map((r) => {
      const f = facts(s.match);
      const st = settleSelection(r.market, r.selection, f);
      const cl = f.status === "finished" ? closing.get(s.match)!.get(`${r.market}|${r.selection}`) : undefined;
      return {
        status: st.status,
        note: st.note,
        closingOdds: cl ? Math.round(cl.odds * 1000) / 1000 : null,
        closingMarketProbability: cl?.marketProbability != null ? roundLikePostgres(cl.marketProbability, 5) : null,
      };
    }),
  );
  const settledValues = values.map((v) => {
    const f = facts(v.match);
    const st = settleSelection(v.market, v.selection, f);
    const cl = f.status === "finished" ? closing.get(v.match)!.get(`${v.market}|${v.selection}`) : undefined;
    return { result: st.status, closingOdds: cl?.odds ?? null, closingMarketProbability: cl?.marketProbability ?? null };
  });

  const evalRows: EvalRow[] = sets.flatMap((s, i) =>
    s.rows.map((r, j) => ({
      matchId: s.match,
      kind: s.kind,
      market: r.market,
      createdAt: setTime(s.order),
      selection: r.selection,
      probability: r.probability,
      status: settledRows[i][j].status,
      closingMarketProbability: settledRows[i][j].closingMarketProbability,
      kickoffAt: byKey.get(s.match)!.kickoffAt,
      competitionId: byKey.get(s.match)!.competition,
    })),
  );
  const valueRows: ValueRow[] = values.map((v, i) => ({
    id: i + 1,
    matchId: v.match,
    market: v.market,
    selection: v.selection,
    firstOdds: v.firstOdds,
    firstExpectedValue: v.firstExpectedValue,
    firstDetectedAt: v.firstDetectedAt,
    result: settledValues[i].result,
    closingOdds: settledValues[i].closingOdds,
    closingMarketProbability: settledValues[i].closingMarketProbability,
    flags: v.flags,
    kickoffAt: byKey.get(v.match)!.kickoffAt,
    competitionId: byKey.get(v.match)!.competition,
  }));
  const names = Object.fromEntries(Object.entries(COMPETITIONS).map(([k, c]) => [k, c.name]));
  const perf = (market: string) => aggregatePerformance(evalRows, valueRows, { market, days: null, competitionId: null, competitionNames: names });
  return {
    selection: SELECTION_CASES.map((c) => ({ ...c, expected: selectionWon(c.market, c.selection, c.home, c.away) })),
    regular: REGULAR_CASES.map((c) => ({ ...c, expected: regularScore(c) })),
    dataset: PERF_DATASET,
    settledRows,
    settledValues,
    performance: { FT_1X2: perf("FT_1X2"), "OU_2.5": perf("OU_2.5") },
    evalRows,
    valueRows,
  };
}

describe("règlement", () => {
  it("1X2, remboursé si nul, double chance, plus/moins, les deux marquent", () => {
    expect(selectionWon("FT_1X2", "home", 2, 1)).toBe(true);
    expect(selectionWon("FT_1X2", "draw", 2, 1)).toBe(false);
    expect(selectionWon("DNB", "home", 1, 1)).toBeNull();
    expect(selectionWon("DC", "X2", 1, 1)).toBe(true);
    expect(selectionWon("OU_2.5", "over", 2, 1)).toBe(true);
    expect(selectionWon("OU_2.5", "under", 1, 1)).toBe(true);
    expect(selectionWon("BTTS", "yes", 3, 0)).toBe(false);
    expect(selectionWon("CS", "1-0", 1, 0)).toBeNull();
    expect(selectionWon("FT_1X2", "home", null, 0)).toBeNull();
  });

  it("temps réglementaire : jamais deviné", () => {
    const base = { status: "finished", home: 3, away: 2, decidedIn: null, regularHome: null, regularAway: null, competitionKind: "league" } as const;
    expect(regularScore(base)).toEqual({ home: 3, away: 2, reason: null });
    expect(regularScore({ ...base, competitionKind: "cup" }).home).toBeNull();
    expect(regularScore({ ...base, competitionKind: "cup", decidedIn: "extra_time", regularHome: 2, regularAway: 2 })).toEqual({
      home: 2,
      away: 2,
      reason: null,
    });
    expect(regularScore({ ...base, competitionKind: "cup", decidedIn: "penalties" }).reason).toMatch(/prolongation/);
  });

  it("règlement d'une sélection : prolongation, annulation, remboursement", () => {
    const f: ScoreFacts = { status: "finished", home: 2, away: 1, decidedIn: "extra_time", regularHome: 1, regularAway: 1, competitionKind: "cup" };
    expect(settleSelection("FT_1X2", "draw", f)).toEqual({
      status: "won",
      note: "Réglée sur le score du temps réglementaire : 1-1 (vainqueur désigné en prolongation).",
    });
    expect(settleSelection("DNB", "home", f).status).toBe("void");
    expect(settleSelection("FT_1X2", "home", { ...f, status: "cancelled" }).status).toBe("void");
    expect(settleSelection("FT_1X2", "home", { ...f, regularHome: null, regularAway: null }).status).toBe("unsettled");
  });

  it("ligne de clôture : dernière cote avant le coup d'envoi, bookmakers complets", () => {
    const k = "2026-01-10T15:00:00Z";
    const cl = closingLine(
      [
        { market: "FT_1X2", selection: "home", bookmaker: "A", odds: 2.0, observedAt: "2026-01-09T10:00:00Z" },
        { market: "FT_1X2", selection: "home", bookmaker: "A", odds: 2.2, observedAt: "2026-01-10T14:00:00Z" },
        { market: "FT_1X2", selection: "draw", bookmaker: "A", odds: 3.4, observedAt: "2026-01-10T14:00:00Z" },
        { market: "FT_1X2", selection: "away", bookmaker: "A", odds: 3.5, observedAt: "2026-01-10T14:00:00Z" },
        { market: "FT_1X2", selection: "home", bookmaker: "B", odds: 2.1, observedAt: "2026-01-10T14:00:00Z" },
        { market: "FT_1X2", selection: "home", bookmaker: "A", odds: 5.0, observedAt: "2026-01-10T15:30:00Z" },
      ],
      k,
    );
    const home = cl.get("FT_1X2|home")!;
    expect(home.odds).toBe(2.2);
    const inv = 1 / 2.2 + 1 / 3.4 + 1 / 3.5;
    expect(home.marketProbability).toBeCloseTo(1 / 2.2 / inv, 12);
  });

  it("arrondi identique à PostgreSQL (moitié vers le haut, en décimal)", () => {
    expect(roundLikePostgres(0.123455, 5)).toBe(0.12346);
    expect(roundLikePostgres(0.123454999, 5)).toBe(0.12345);
    expect(roundLikePostgres(0.5, 0)).toBe(1);
  });
});

describe("Performance Lab", () => {
  it("intervalles de confiance et verdicts", () => {
    const e = meanEstimate(4, 4, 6)!; // valeurs 0, 1, 1, 2
    expect(e.mean).toBe(1);
    expect(e.high - e.mean).toBeCloseTo(1.96 * Math.sqrt(2 / 3 / 4), 12);
    expect(meanEstimate(0, 0, 0)).toBeNull();
    const w = wilson(5, 10)!;
    expect(w.value).toBe(0.5);
    expect(w.low).toBeCloseTo(0.2366, 3);
    expect(verdictFromDelta({ mean: -0.05, low: -0.08, high: -0.01, n: 40 })).toBe("better");
    expect(verdictFromDelta({ mean: -0.05, low: -0.08, high: 0.01, n: 40 })).toBe("similar");
    expect(verdictFromDelta({ mean: -0.05, low: -0.08, high: -0.01, n: 12 })).toBe("insufficient");
    expect(verdictFromDelta(null)).toBe("no_market");
  });

  it("référence naïve : entropie et Brier des fréquences observées", () => {
    const n = naiveScores({ home: 2, draw: 1, away: 1 }, ["home", "draw", "away"])!;
    expect(n.logLoss).toBeCloseTo(-(0.5 * Math.log(0.5) + 2 * 0.25 * Math.log(0.25)), 12);
    expect(n.brier).toBeCloseTo(1 - (0.25 + 0.0625 * 2), 12);
  });

  it("semaine du coup d'envoi = lundi UTC", () => {
    expect(weekKey("2026-01-05T19:00:00Z")).toBe("2026-01-05");
    expect(weekKey("2026-01-11T23:59:00Z")).toBe("2026-01-05");
    expect(weekKey("2026-01-12T00:00:00Z")).toBe("2026-01-12");
  });

  it("jeu de parité : dernier jeu, jeux incomplets exclus, marché apparié, première détection", () => {
    const ref = referenceResults();
    const p = ref.performance.FT_1X2;
    const engine = p.sources.find((s) => s.source === "engine")!;
    expect(p.sources[0].source).toBe("engine");
    // 42 rencontres − annulée − interrompue − 2 non réglables − score absent − jeu incomplet = 36
    expect(engine.overall!.n).toBe(36);
    expect(engine.overall!.n_paired).toBeGreaterThan(10);
    expect(engine.overall!.n_paired).toBeLessThan(36);
    expect(engine.by_market.map((m) => m.market)).toEqual(["BTTS", "DNB", "FT_1X2", "OU_1.5", "OU_2.5", "OU_3.5"]);
    // DNB : nuls remboursés exclus
    expect(engine.by_market.find((m) => m.market === "DNB")!.n).toBeLessThan(36);
    expect(engine.calibration.reduce((s, c) => s + c.n, 0)).toBe(36 * 3);
    expect(engine.weekly.reduce((s, w) => s + w.n, 0)).toBe(36);
    expect(p.value.n).toBeGreaterThan(5);
    // Deux signaux pour la même sélection : un seul compté (le premier)
    expect(p.value.n + p.value.pending).toBeLessThan(ref.valueRows.length);

    const report = finalizePerformance({
      ...(p as Pick<RawPerformance, "sources" | "value">),
      market: "FT_1X2",
      days: null,
      competition: null,
      generated_at: "x",
      backtests: [],
      ai: [],
    });
    const s = report.sources[0].summary!;
    expect(s.logLoss!.mean).toBeGreaterThan(0.6);
    expect(s.logLoss!.mean).toBeLessThan(1.6);
    expect(s.brier!.low).toBeLessThan(s.brier!.mean);
    expect(report.sources[0].ece).toBeGreaterThanOrEqual(0);
    expect(report.value.roi!.n).toBe(p.value.n);
  });

  it("vecteurs de parité SQL à jour", () => {
    const ref = referenceResults();
    const json = JSON.stringify({
      selection: ref.selection,
      regular: ref.regular,
      dataset: ref.dataset,
      settledRows: ref.settledRows,
      settledValues: ref.settledValues,
      performance: ref.performance,
    });
    if (process.env.UPDATE_VECTORS) fs.writeFileSync(VECTORS, json + "\n");
    expect(fs.readFileSync(VECTORS, "utf8").trim()).toBe(json);
  });
});
