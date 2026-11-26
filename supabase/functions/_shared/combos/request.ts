/**
 * Validation des requêtes du générateur et du simulateur, partagée par la
 * fonction Edge et le mode démonstration. Toute valeur hors bornes est
 * refusée avec un message explicite plutôt que corrigée en silence.
 */
import { type GenerateOptions, GENERATOR_LIMITS, type Objective } from "./combination.ts";
import { FAMILY_LABELS, type LegSpec, type MarketFamily, predicateFor } from "./selections.ts";
import { type ScenarioAdjustment, SIMULATION_LIMITS, type SimulationRequest } from "./simulate.ts";

export const MAX_MATCHES = 20;
const OBJECTIVES: Objective[] = ["probability", "expected_value", "target_odds"];
const MODES = ["auto", "exhaustive", "optimized"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number) => (v === undefined || v === null ? fallback : typeof v === "number" ? v : Number.NaN);

/** Les identifiants de démonstration ne sont pas des UUID : `strictIds` est désactivé en démo. */
export function parseGenerate(body: unknown, strictIds = true): Parsed<GenerateOptions> {
  if (!isObj(body)) return { ok: false, error: "Requête invalide." };
  const ids = body.matchIds;
  if (!Array.isArray(ids) || !ids.length) return { ok: false, error: "Choisissez au moins une rencontre." };
  if (ids.length > MAX_MATCHES) return { ok: false, error: `${MAX_MATCHES} rencontres au maximum par génération.` };
  if (!ids.every((id) => typeof id === "string" && (strictIds ? UUID.test(id) : id.length > 0 && id.length <= 64))) {
    return { ok: false, error: "Identifiant de rencontre invalide." };
  }
  const families = body.families;
  if (!Array.isArray(families) || !families.length || !families.every((f) => typeof f === "string" && f in FAMILY_LABELS)) {
    return { ok: false, error: "Choisissez au moins un type de marché." };
  }
  const minLegs = num(body.minLegs, 2);
  const maxLegs = num(body.maxLegs, 4);
  if (!Number.isInteger(minLegs) || !Number.isInteger(maxLegs) || minLegs < 2 || maxLegs > GENERATOR_LIMITS.maxLegs || minLegs > maxLegs) {
    return { ok: false, error: `Le nombre de sélections doit aller de 2 à ${GENERATOR_LIMITS.maxLegs}, le minimum ne dépassant pas le maximum.` };
  }
  const minLegProbability = num(body.minLegProbability, 0.3);
  const minCombinationProbability = num(body.minCombinationProbability, 0);
  if (!(minLegProbability >= 0.01 && minLegProbability <= 0.99))
    return { ok: false, error: "La probabilité minimale par sélection doit être comprise entre 1 % et 99 %." };
  if (!(minCombinationProbability >= 0 && minCombinationProbability <= 0.99))
    return { ok: false, error: "La probabilité minimale de la combinaison doit être comprise entre 0 % et 99 %." };
  const maxLegProbability = num(body.maxLegProbability, 0.995);
  if (!(maxLegProbability > minLegProbability && maxLegProbability <= 0.995)) {
    return { ok: false, error: "La probabilité maximale par sélection doit dépasser la minimale, sans aller au-delà de 99,5 %." };
  }
  const objective = body.objective ?? "probability";
  if (typeof objective !== "string" || !OBJECTIVES.includes(objective as Objective)) return { ok: false, error: "Objectif inconnu." };
  let targetOdds: number | null = null;
  if (objective === "target_odds") {
    targetOdds = num(body.targetOdds, Number.NaN);
    if (!(targetOdds >= 1.1 && targetOdds <= 1000)) return { ok: false, error: "La cote visée doit être comprise entre 1,10 et 1 000." };
  }
  const mode = body.mode ?? "auto";
  if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) return { ok: false, error: "Mode de génération inconnu." };
  const limit = num(body.limit, 10);
  if (!Number.isInteger(limit) || limit < 1 || limit > GENERATOR_LIMITS.maxResults)
    return { ok: false, error: `Entre 1 et ${GENERATOR_LIMITS.maxResults} résultats.` };
  if (body.allowSameMatch !== undefined && typeof body.allowSameMatch !== "boolean")
    return { ok: false, error: "Option « même rencontre » invalide." };
  return {
    ok: true,
    value: {
      matchIds: [...new Set(ids as string[])],
      families: [...new Set(families as MarketFamily[])],
      minLegs,
      maxLegs,
      minLegProbability,
      maxLegProbability,
      minCombinationProbability,
      allowSameMatch: body.allowSameMatch === true,
      objective: objective as Objective,
      targetOdds,
      mode: mode as GenerateOptions["mode"],
      limit,
    },
  };
}

export function parseLegs(value: unknown, strictIds = true): Parsed<LegSpec[]> {
  if (!Array.isArray(value) || !value.length) return { ok: false, error: "Ajoutez au moins une sélection." };
  if (value.length > 12) return { ok: false, error: "12 sélections au maximum." };
  const legs: LegSpec[] = [];
  for (const l of value) {
    if (!isObj(l) || typeof l.matchId !== "string" || typeof l.market !== "string" || typeof l.selection !== "string")
      return { ok: false, error: "Sélection invalide." };
    if (strictIds ? !UUID.test(l.matchId) : !l.matchId || l.matchId.length > 64) return { ok: false, error: "Identifiant de rencontre invalide." };
    if (!predicateFor(l.market, l.selection)) return { ok: false, error: `Sélection non combinable : ${l.market} ${l.selection}.` };
    legs.push({ matchId: l.matchId, market: l.market, selection: l.selection });
  }
  return { ok: true, value: legs };
}

export function parseSimulate(body: unknown, strictIds = true): Parsed<SimulationRequest> {
  if (!isObj(body)) return { ok: false, error: "Requête invalide." };
  const legs = parseLegs(body.legs, strictIds);
  if (!legs.ok) return legs;
  const iterations = num(body.iterations, 10_000);
  if (!Number.isInteger(iterations) || iterations < SIMULATION_LIMITS.min || iterations > SIMULATION_LIMITS.max) {
    return { ok: false, error: `Le nombre de tirages doit être un entier entre ${SIMULATION_LIMITS.min} et ${SIMULATION_LIMITS.max}.` };
  }
  const seed = body.seed === undefined || body.seed === null ? null : num(body.seed, Number.NaN);
  if (seed !== null && !(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff)) return { ok: false, error: "Graine invalide." };
  let scenario: ScenarioAdjustment[] | null = null;
  if (body.scenario !== undefined && body.scenario !== null) {
    if (!Array.isArray(body.scenario) || body.scenario.length > 12) return { ok: false, error: "Scénario invalide." };
    scenario = [];
    for (const s of body.scenario) {
      if (!isObj(s) || typeof s.matchId !== "string") return { ok: false, error: "Scénario invalide." };
      const home = num(s.home, 1);
      const away = num(s.away, 1);
      if (!(home >= 0.5 && home <= 1.5 && away >= 0.5 && away <= 1.5))
        return { ok: false, error: "Les ajustements de scénario doivent rester entre 0,5 et 1,5." };
      scenario.push({ matchId: s.matchId, home, away });
    }
  }
  return { ok: true, value: { legs: legs.value, iterations, seed, scenario } };
}
