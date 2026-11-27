import { supabase } from "@/services/supabase/client";

export type SyncJob = "health" | "map-competitions" | "fixtures" | "results" | "standings" | "odds" | "history" | "live";

/** Appelle l'Edge Function sports-sync avec la session de l'administrateur connecté. */
export async function runSync(job: SyncJob, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  const { data, error } = await supabase.functions.invoke("sports-sync", { body: { job, ...extra } });
  if (error) {
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const body = ctx ? await ctx.json() : null;
      if (body?.error) message = body.error;
    } catch {
      /* corps illisible : message d'origine conservé */
    }
    throw new Error(message);
  }
  return (data ?? {}) as Record<string, unknown>;
}

export const SECRET_NAMES: Record<string, string> = {
  "api-football": "API_FOOTBALL_KEY",
  "football-data": "FOOTBALL_DATA_TOKEN",
  sportmonks: "SPORTMONKS_TOKEN",
  "the-odds-api": "THE_ODDS_API_KEY",
};

/** Appelle l'Edge Function stats-engine (moteur statistique) avec la session de l'administrateur. */
export async function runEngineJob(body: { job: "status" | "run"; competition?: string }): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  const { data, error } = await supabase.functions.invoke("stats-engine", { body });
  if (error) {
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const parsed = ctx ? await ctx.json() : null;
      if (parsed?.error) message = parsed.error;
    } catch {
      /* corps illisible : message d'origine conservé */
    }
    throw new Error(message);
  }
  return (data ?? {}) as Record<string, unknown>;
}

/** Appelle l'Edge Function ai-orchestrator (test de connexion des IA) avec la session de l'administrateur. */
export async function runAiHealth(provider?: string): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  const { data, error } = await supabase.functions.invoke("ai-orchestrator", { body: { job: "health", ...(provider ? { provider } : {}) } });
  if (error) {
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const parsed = ctx ? await ctx.json() : null;
      if (parsed?.error) message = parsed.error;
    } catch {
      /* corps illisible : message d'origine conservé */
    }
    throw new Error(message);
  }
  return (data ?? {}) as Record<string, unknown>;
}

export const AI_SECRET_NAMES: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

/** Appelle l'Edge Function notify-email (test de connexion Resend, e-mail d'essai, envoi des notifications en attente). */
export async function runEmailJob(job: "health" | "test" | "dispatch"): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  const { data, error } = await supabase.functions.invoke("notify-email", { body: { job } });
  if (error) {
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const body = ctx ? await ctx.json() : null;
      if (body?.message) message = body.message;
      else if (body?.error) message = body.error;
    } catch {
      /* corps illisible : message d'origine conservé */
    }
    throw new Error(message);
  }
  return (data ?? {}) as Record<string, unknown>;
}
