/**
 * Logique de la fonction « combinator », indépendante de Deno pour être testée.
 *
 * Ordre volontaire : validation → lecture des données → contrôle de la
 * combinaison → consommation du quota → calcul. Une requête invalide ou une
 * rencontre sans estimation publiée ne consomme donc jamais de quota.
 */
import {
  buildModel,
  COMBOS_VERSION,
  evaluate,
  generate,
  type MatchModel,
  type ModelSource,
  parseGenerate,
  parseSimulate,
  simulate,
} from "../../_shared/combos/index.ts";

export interface QuotaResult {
  allowed: boolean;
  reason?: string;
  used?: number;
  limit?: number;
  remaining?: number;
  max_iterations?: number;
}

export interface Deps {
  inputs(matchIds: string[]): Promise<ModelSource[]>;
  reserve(job: "generate" | "simulate", iterations: number | null): Promise<QuotaResult>;
  now?: () => Date;
}

export interface HandlerResponse {
  status: number;
  body: Record<string, unknown>;
}

export function quotaMessage(q: QuotaResult, job: "generate" | "simulate"): string {
  if (q.reason === "self_excluded")
    return "Auto-exclusion active : les combinaisons et simulations sont suspendues jusqu'à la fin de la période choisie.";
  if (q.reason === "daily_limit")
    return "Limite d'utilisation quotidienne atteinte : les combinaisons et simulations reprendront demain (minuit UTC).";
  if (q.reason === "suspended") return "Compte suspendu : les combinaisons et simulations sont indisponibles.";
  if (q.reason === "iterations_exceeded")
    return `Votre offre autorise ${(q.max_iterations ?? 10000).toLocaleString("fr-FR")} tirages au maximum par simulation.`;
  const what = job === "generate" ? "générations de combinaisons" : "simulations";
  return `Quota journalier de ${what} atteint${q.limit != null ? ` (${q.used ?? q.limit}/${q.limit})` : ""} : il se renouvelle à minuit UTC.`;
}

async function loadModels(deps: Deps, ids: string[]) {
  const sources = await deps.inputs(ids);
  const models = new Map<string, MatchModel>();
  for (const s of sources) {
    const m = buildModel(s);
    if (m) models.set(m.matchId, m);
  }
  const skipped = ids.filter((id) => !models.has(id));
  return { models, skipped };
}

const SKIP_NOTE = "rencontre commencée, terminée, inconnue ou sans estimation publiée par le moteur";

export async function handle(body: unknown, deps: Deps): Promise<HandlerResponse> {
  const job = (body as { job?: unknown } | null)?.job;
  const now = (deps.now ?? (() => new Date()))().toISOString();

  if (job === "generate") {
    const parsed = parseGenerate((body as { request?: unknown }).request);
    if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
    const { models, skipped } = await loadModels(deps, parsed.value.matchIds);
    if (!models.size) return { status: 422, body: { error: `Aucune rencontre exploitable : ${SKIP_NOTE}.`, skipped } };
    const quota = await deps.reserve("generate", null);
    if (!quota.allowed)
      return { status: quota.reason === "quota_exceeded" ? 429 : 403, body: { error: quotaMessage(quota, "generate"), reason: quota.reason, quota } };
    const result = generate(models, { ...parsed.value, matchIds: parsed.value.matchIds.filter((id) => models.has(id)) });
    if (skipped.length)
      result.notes.unshift(`${skipped.length} rencontre${skipped.length > 1 ? "s" : ""} écartée${skipped.length > 1 ? "s" : ""} : ${SKIP_NOTE}.`);
    return { status: 200, body: { job, version: COMBOS_VERSION, generatedAt: now, result, skipped, quota } };
  }

  if (job === "simulate") {
    const parsed = parseSimulate((body as { request?: unknown }).request);
    if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
    const ids = [...new Set(parsed.value.legs.map((l) => l.matchId))];
    const { models } = await loadModels(deps, ids);
    const check = evaluate(models, parsed.value.legs);
    if (!check.ok) return { status: 422, body: { error: check.error } };
    const quota = await deps.reserve("simulate", parsed.value.iterations);
    if (!quota.allowed)
      return { status: quota.reason === "quota_exceeded" ? 429 : 403, body: { error: quotaMessage(quota, "simulate"), reason: quota.reason, quota } };
    const out = simulate(models, parsed.value);
    if (!out.ok) return { status: 422, body: { error: out.error } };
    return { status: 200, body: { job, version: COMBOS_VERSION, generatedAt: now, result: out.result, quota } };
  }

  return { status: 400, body: { error: "Tâche inconnue : utilisez « generate » ou « simulate »." } };
}
