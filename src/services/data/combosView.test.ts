import { describe, expect, it } from "vitest";
import { evaluate, generate } from "@combos/index.ts";
import { generateDemoDay } from "@/services/demo/generator";
import type { Account } from "@/services/account";
import {
  buildModels,
  combinability,
  defaultComboName,
  legsFromParam,
  maxIterations,
  oddsRowsFromInsight,
  parseSaved,
  quotaSentence,
  quotaView,
  snapshotOf,
} from "./combosView";

const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 1);
tomorrow.setHours(12, 0, 0, 0);
const insights = generateDemoDay(tomorrow).dashboard.insights;

const account = (plan: string, quotas: Partial<Account["plan"]["quotas"]>, usage: Account["usage_today"] = {}) =>
  ({
    plan: {
      id: plan,
      name: plan,
      quotas: {
        ai_analyses_per_day: 0,
        combinations_per_day: 3,
        simulations_per_day: 3,
        simulation_max_iterations: 10000,
        favorites_max: 10,
        ...quotas,
      },
    },
    usage_today: usage,
  }) as unknown as Account;

describe("modèles de combinaison depuis les rencontres", () => {
  it("retient les rencontres à venir publiées par le moteur, avec leurs cotes 1X2", () => {
    const models = buildModels(insights, Object.fromEntries(insights.map((i) => [i.match.id, oddsRowsFromInsight(i)])));
    const published = insights.filter((i) => i.engine?.status === "published");
    expect(models.size).toBe(published.length);
    expect(models.size).toBeGreaterThan(2);
    const withOdds = published.find((i) => i.odds)!;
    const m = models.get(withOdds.match.id)!;
    expect(m.quotes["FT_1X2|home"].best).toBe(withOdds.odds!.home);
    // La matrice reproduit la probabilité 1X2 publiée (masse hors matrice exceptée)
    const r = evaluate(models, [{ matchId: withOdds.match.id, market: "FT_1X2", selection: "home" }]);
    expect(r.ok && Math.abs(r.combination.probability - withOdds.stats!.probabilities.home)).toBeLessThan(0.01);
  });

  it("écarte une rencontre commencée ou non publiée, avec le motif", () => {
    const i = insights[0];
    expect(combinability({ ...i, match: { ...i.match, status: "live" } }).ok).toBe(false);
    const r = combinability({ ...i, engine: null });
    expect(r.ok === false && r.reason).toContain("moteur");
  });

  it("en démonstration, seules les cotes 1X2 existent : pas de cote inventée pour les autres marchés", () => {
    const models = buildModels(insights, Object.fromEntries(insights.map((i) => [i.match.id, oddsRowsFromInsight(i)])));
    for (const m of models.values()) expect(Object.keys(m.quotes).every((k) => k.startsWith("FT_1X2|"))).toBe(true);
    const res = generate(models, {
      matchIds: [...models.keys()],
      families: ["OU", "BTTS"],
      minLegs: 2,
      maxLegs: 3,
      minLegProbability: 0.3,
      minCombinationProbability: 0,
      allowSameMatch: false,
      objective: "probability",
      mode: "auto",
      limit: 5,
    });
    expect(res.combinations.length).toBeGreaterThan(0);
    expect(res.combinations.every((c) => c.offeredOdds === null && c.expectedValue === null)).toBe(true);
  });
});

describe("quotas affichés", () => {
  it("restant du jour, sans limite pour un administrateur", () => {
    const q = quotaView(account("starter", { combinations_per_day: 20 }, { combinations_per_day: 5 }), "starter", "combinations_per_day");
    expect(q).toEqual({ unlimited: false, limit: 20, used: 5, remaining: 15 });
    expect(quotaSentence(q, ["génération", "générations"])).toBe("15 générations restantes aujourd'hui sur 20.");
    expect(quotaView(null, "admin", "simulations_per_day")?.unlimited).toBe(true);
    expect(quotaView(null, "premium", "simulations_per_day")).toBeNull();
  });

  it("tirages maximum selon l'offre", () => {
    expect(maxIterations(account("premium", { simulation_max_iterations: 50000 }), "premium")).toBe(50000);
    expect(maxIterations(account("free", {}), "free")).toBe(10000);
    expect(maxIterations(null, "admin")).toBe(100000);
    expect(maxIterations(null, "premium")).toBe(50000);
  });
});

describe("combinaisons enregistrées", () => {
  it("lit une ligne en ignorant les sélections invalides", () => {
    const s = parseSaved({
      id: "x",
      name: "Test",
      created_at: "2026-11-26T10:00:00Z",
      legs: [{ matchId: "a", market: "FT_1X2", selection: "home" }, { matchId: "b", market: "DNB", selection: "home" }, "bad"],
      snapshot: { probability: 0.2, date: "2026-11-27", legs: [{ label: "Victoire domicile", matchLabel: "A – B", kickoff: "x" }], offeredOdds: "4" },
    });
    expect(s.legs).toEqual([{ matchId: "a", market: "FT_1X2", selection: "home" }]);
    expect(s.snapshot).toMatchObject({ probability: 0.2, date: "2026-11-27", offeredOdds: null, fairOdds: null });
  });

  it("instantané compact et nom par défaut", () => {
    const models = buildModels(insights, {});
    const ids = [...models.keys()].slice(0, 2);
    const r = evaluate(
      models,
      ids.map((matchId) => ({ matchId, market: "DC", selection: "1X" })),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const snap = snapshotOf(r.combination, "2026-11-27", "v");
    expect(snap.legs).toHaveLength(2);
    expect(snap.probability).toBeCloseTo(r.combination.probability, 12);
    expect(JSON.stringify(snap).length).toBeLessThan(2000);
    expect(defaultComboName(r.combination, new Date("2026-11-27T12:00:00"))).toBe("Combinaison du 27/11, 2 sélections");
  });

  it("sélections lues dans l'URL", () => {
    expect(legsFromParam(null)).toEqual([]);
    expect(legsFromParam("m1:OU_2.5:over,m2:XX:yes")).toEqual([{ matchId: "m1", market: "OU_2.5", selection: "over" }]);
  });
});
