import { describe, expect, it } from "vitest";
import { scoreMatrix } from "../../_shared/engine/dixonColes.ts";
import { compactMatrix } from "../../_shared/engine/markets.ts";
import type { ModelSource } from "../../_shared/combos/index.ts";
import { type Deps, handle, quotaMessage, type QuotaResult } from "./handler.ts";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const ID3 = "33333333-3333-4333-8333-333333333333";

const source = (id: string, lh: number, la: number, published = true): ModelSource => ({
  matchId: id,
  kickoff: "2026-11-25T19:00:00Z",
  status: "scheduled",
  home: `H${id.slice(0, 2)}`,
  away: `A${id.slice(0, 2)}`,
  competition: "Test",
  dataQuality: 70,
  engine: published
    ? { status: "published", scoreMatrix: compactMatrix(scoreMatrix(lh, la, -0.05), 6) }
    : { status: "insufficient_data", scoreMatrix: null },
  oddsRows: [{ market: "FT_1X2", selection: "home", bookmaker: "bk", odds: 1.9 }],
});

function deps(quota: QuotaResult = { allowed: true, used: 1, limit: 20, remaining: 19 }) {
  const calls: { job: string; iterations: number | null }[] = [];
  const d: Deps = {
    inputs: async (ids) => [source(ID1, 1.6, 0.9), source(ID2, 1.2, 1.2), source(ID3, 1, 1, false)].filter((s) => ids.includes(s.matchId)),
    reserve: async (job, iterations) => {
      calls.push({ job, iterations });
      return quota;
    },
    now: () => new Date("2026-11-24T10:00:00Z"),
  };
  return { d, calls };
}

const genReq = (extra = {}) => ({
  job: "generate",
  request: { matchIds: [ID1, ID2, ID3], families: ["1X2", "DC", "OU", "BTTS"], maxLegs: 3, ...extra },
});

describe("combinator : génération", () => {
  it("génère, consomme un quota et signale les rencontres écartées", async () => {
    const { d, calls } = deps();
    const r = await handle(genReq(), d);
    expect(r.status).toBe(200);
    const result = r.body.result as { combinations: unknown[]; notes: string[] };
    expect(result.combinations.length).toBeGreaterThan(0);
    expect(r.body.skipped).toEqual([ID3]);
    expect(result.notes[0]).toContain("1 rencontre écartée");
    expect(calls).toEqual([{ job: "generate", iterations: null }]);
    expect(r.body.generatedAt).toBe("2026-11-24T10:00:00.000Z");
  });

  it("requête invalide ou aucune rencontre exploitable : pas de quota consommé", async () => {
    const { d, calls } = deps();
    expect((await handle(genReq({ maxLegs: 9 }), d)).status).toBe(400);
    const none = await handle({ job: "generate", request: { matchIds: [ID3], families: ["1X2"] } }, d);
    expect(none.status).toBe(422);
    expect(calls).toEqual([]);
  });

  it("quota atteint ou auto-exclusion : refus explicite", async () => {
    const q = await handle(genReq(), deps({ allowed: false, reason: "quota_exceeded", used: 3, limit: 3 }).d);
    expect(q.status).toBe(429);
    expect(q.body.error).toContain("(3/3)");
    const s = await handle(genReq(), deps({ allowed: false, reason: "self_excluded" }).d);
    expect(s.status).toBe(403);
    expect(String(s.body.error)).toContain("Auto-exclusion");
  });
});

describe("combinator : simulation", () => {
  const simReq = (legs: unknown[], extra = {}) => ({ job: "simulate", request: { legs, iterations: 10000, seed: 1, ...extra } });

  it("simule une combinaison valide", async () => {
    const { d, calls } = deps();
    const r = await handle(
      simReq([
        { matchId: ID1, market: "FT_1X2", selection: "home" },
        { matchId: ID2, market: "BTTS", selection: "yes" },
      ]),
      d,
    );
    expect(r.status).toBe(200);
    const res = r.body.result as { iterations: number; frequency: number; exactProbability: number };
    expect(res.iterations).toBe(10000);
    expect(Math.abs(res.frequency - res.exactProbability)).toBeLessThan(0.03);
    expect(calls).toEqual([{ job: "simulate", iterations: 10000 }]);
  });

  it("sélections incompatibles ou rencontre sans estimation : refus sans quota", async () => {
    const { d, calls } = deps();
    const bad = await handle(
      simReq([
        { matchId: ID1, market: "FT_1X2", selection: "home" },
        { matchId: ID1, market: "FT_1X2", selection: "draw" },
      ]),
      d,
    );
    expect(bad.status).toBe(422);
    expect(String(bad.body.error)).toContain("incompatibles");
    expect((await handle(simReq([{ matchId: ID3, market: "FT_1X2", selection: "home" }]), d)).status).toBe(422);
    expect(calls).toEqual([]);
  });

  it("tirages au-delà de l'offre : message avec la limite", async () => {
    const r = await handle(
      simReq([{ matchId: ID1, market: "FT_1X2", selection: "home" }], { iterations: 50000 }),
      deps({ allowed: false, reason: "iterations_exceeded", max_iterations: 10000 }).d,
    );
    expect(r.status).toBe(403);
    expect(String(r.body.error)).toMatch(/^Votre offre autorise 10\s000 tirages au maximum/);
  });

  it("tâche inconnue", async () => {
    expect((await handle({ job: "bet" }, deps().d)).status).toBe(400);
    expect((await handle(null, deps().d)).status).toBe(400);
  });

  it("messages de quota", () => {
    expect(quotaMessage({ allowed: false, reason: "quota_exceeded", used: 20, limit: 20 }, "simulate")).toContain("simulations");
  });
});

describe("refus liés au compte (Phase 10)", () => {
  it("limite quotidienne et suspension : messages dédiés, jamais « quota atteint »", () => {
    expect(quotaMessage({ allowed: false, reason: "daily_limit" }, "generate")).toMatch(/Limite d'utilisation quotidienne/);
    expect(quotaMessage({ allowed: false, reason: "suspended" }, "simulate")).toMatch(/Compte suspendu/);
  });
});
