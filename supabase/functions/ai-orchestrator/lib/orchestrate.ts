/**
 * Orchestrateur : interroge les fournisseurs en parallèle, valide chaque
 * réponse et tolère les pannes (une IA en échec n'empêche pas les autres).
 *
 *  - délai maximal par appel et budget global (limite d'exécution de l'Edge Function) ;
 *  - une seule nouvelle tentative, uniquement pour les erreurs transitoires ;
 *  - après une sortie refusée par la validation, la seconde tentative renvoie
 *    l'erreur au modèle pour correction ;
 *  - coût calculé seulement si l'administrateur a saisi les tarifs.
 */
import { buildUserPrompt, correctionPrompt, SYSTEM_PROMPT } from "./prompt.ts";
import { type ChatMessage, complete } from "./providers.ts";
import { type AiAnalysis, extractJson, validateAnalysis } from "./schema.ts";
import { AiError, type AiErrorKind, type AiProviderId, type AiProviderSettings, type FetchLike, RETRYABLE, type Usage } from "./types.ts";

export interface AttemptLog {
  attempt: number;
  status: "success" | "error";
  errorKind: AiErrorKind | null;
  error: string | null;
  httpStatus: number | null;
  latencyMs: number;
  usage: Usage;
  costUsd: number | null;
  servedModel: string | null;
}

export interface ProviderOutcome {
  provider: AiProviderId;
  model: string;
  status: "success" | "error";
  analysis: AiAnalysis | null;
  warnings: string[];
  error: string | null;
  /** « missing_config » : clé absente, aucun appel effectué. */
  errorKind: AiErrorKind | "missing_config" | null;
  latencyMs: number;
  attempts: AttemptLog[];
}

export interface ProviderJob {
  provider: AiProviderId;
  key: string;
  settings: AiProviderSettings;
}

export interface RunOptions {
  /** Budget global en millisecondes pour toutes les tentatives d'un fournisseur. */
  budgetMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Budget par défaut : sous la limite de 150 s d'une Edge Function (offre gratuite). */
export const DEFAULT_BUDGET_MS = 135_000;
const MIN_RETRY_WINDOW_MS = 10_000;
const RATE_LIMIT_PAUSE_MS = 2_000;

export function computeCost(usage: Usage, settings: AiProviderSettings): number | null {
  if (settings.priceInputPerM == null || settings.priceOutputPerM == null) return null;
  if (usage.inputTokens == null || usage.outputTokens == null) return null;
  const cost = (usage.inputTokens * settings.priceInputPerM + usage.outputTokens * settings.priceOutputPerM) / 1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function runProvider(job: ProviderJob, context: unknown, fetchFn: FetchLike, options: RunOptions = {}): Promise<ProviderOutcome> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const budget = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const start = now();
  const attempts: AttemptLog[] = [];
  let messages: ChatMessage[] = [{ role: "user", content: buildUserPrompt(context) }];
  let settings = job.settings;
  let lastError: AiError | null = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const remaining = budget - (now() - start);
    if (attempt > 1 && remaining < MIN_RETRY_WINDOW_MS) break;
    const timeoutMs = Math.max(5_000, Math.min(settings.timeoutSeconds * 1000, remaining - 1_000));
    const t0 = now();
    let text: string | null = null;
    try {
      const raw = await complete(job.provider, job.key, settings, SYSTEM_PROMPT, messages, fetchFn, timeoutMs);
      text = raw.text;
      let parsed: unknown;
      try {
        parsed = extractJson(raw.text);
      } catch (e) {
        throw Object.assign(new AiError(`Réponse non conforme : ${e instanceof Error ? e.message : String(e)}`, "invalid_output"), { raw });
      }
      const result = validateAnalysis(parsed);
      if (!result.ok) throw Object.assign(new AiError(`Réponse non conforme : ${result.error}`, "invalid_output"), { raw });
      attempts.push({
        attempt,
        status: "success",
        errorKind: null,
        error: null,
        httpStatus: 200,
        latencyMs: now() - t0,
        usage: raw.usage,
        costUsd: computeCost(raw.usage, settings),
        servedModel: raw.servedModel,
      });
      return {
        provider: job.provider,
        model: settings.model,
        status: "success",
        analysis: result.value,
        warnings: result.warnings,
        error: null,
        errorKind: null,
        latencyMs: now() - start,
        attempts,
      };
    } catch (e) {
      const err = e instanceof AiError ? e : new AiError(e instanceof Error ? e.message : String(e), "unavailable");
      // Une réponse reçue mais refusée a tout de même consommé des jetons
      const raw = (e as { raw?: { usage: Usage; servedModel: string | null } }).raw;
      const usage = raw?.usage ?? { inputTokens: null, outputTokens: null };
      attempts.push({
        attempt,
        status: "error",
        errorKind: err.kind,
        error: err.message,
        httpStatus: err.httpStatus ?? (raw ? 200 : null),
        latencyMs: now() - t0,
        usage,
        costUsd: computeCost(usage, settings),
        servedModel: raw?.servedModel ?? null,
      });
      lastError = err;
      if (!RETRYABLE.includes(err.kind)) break;
      if (err.kind === "invalid_output" && text != null && text.trim()) {
        const reason = err.message.replace(/^Réponse non conforme : /, "");
        messages = [...messages, { role: "assistant", content: text.slice(0, 6000) }, { role: "user", content: correctionPrompt(reason) }];
      } else if (err.kind === "truncated") {
        settings = { ...settings, maxOutputTokens: Math.min(8000, Math.round(settings.maxOutputTokens * 1.6)) };
      } else if (err.kind === "rate_limit") {
        await sleep(RATE_LIMIT_PAUSE_MS);
      }
    }
  }

  return {
    provider: job.provider,
    model: job.settings.model,
    status: "error",
    analysis: null,
    warnings: [],
    error: lastError?.message ?? "Budget de temps épuisé avant la seconde tentative.",
    errorKind: lastError?.kind ?? "timeout",
    latencyMs: now() - start,
    attempts,
  };
}

/** Lance les fournisseurs en parallèle ; le résultat contient une entrée par fournisseur, réussie ou non. */
export async function runAll(jobs: ProviderJob[], context: unknown, fetchFn: FetchLike, options: RunOptions = {}): Promise<ProviderOutcome[]> {
  const settled = await Promise.allSettled(jobs.map((job) => runProvider(job, context, fetchFn, options)));
  return settled.map((s, i) =>
    s.status === "fulfilled"
      ? s.value
      : {
          provider: jobs[i].provider,
          model: jobs[i].settings.model,
          status: "error" as const,
          analysis: null,
          warnings: [],
          error: s.reason instanceof Error ? s.reason.message : String(s.reason),
          errorKind: "unavailable" as const,
          latencyMs: 0,
          attempts: [],
        },
  );
}

export function totalUsage(outcome: ProviderOutcome): { inputTokens: number | null; outputTokens: number | null; costUsd: number | null } {
  const sum = (pick: (a: AttemptLog) => number | null) => {
    const values = outcome.attempts.map(pick).filter((v): v is number => v != null);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  const cost = sum((a) => a.costUsd);
  return {
    inputTokens: sum((a) => a.usage.inputTokens),
    outputTokens: sum((a) => a.usage.outputTokens),
    costUsd: cost == null ? null : Math.round(cost * 1e6) / 1e6,
  };
}
