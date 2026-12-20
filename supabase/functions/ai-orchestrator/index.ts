/**
 * GermySoft-Predict — Edge Function « ai-orchestrator » (GermySoft AI Orchestrator)
 *
 * Tâches (champ « job » du corps JSON) :
 *   health    Test de connexion réel (liste des modèles, aucun jeton consommé).
 *             « provider » : un fournisseur précis (administrateur) ; sinon tous les fournisseurs activés.
 *   analyze   Analyse d'une rencontre (« match_id ») par les IA activées, en parallèle.
 *             « force » (administrateur) : ignore le cache.
 *
 * Autorisation : utilisateur connecté (analyze, soumis au quota de son offre), administrateur
 * (health, force) ou tâche planifiée (en-tête x-cron-secret).
 * Les clés OPENAI_API_KEY, ANTHROPIC_API_KEY et DEEPSEEK_API_KEY sont lues dans Supabase Secrets
 * et ne sont jamais renvoyées ni journalisées.
 */
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { buildPromptContext, USER_ERROR_MESSAGES } from "./lib/context.ts";
import { type ProviderJob, type ProviderOutcome, runAll, totalUsage } from "./lib/orchestrate.ts";
import { PROMPT_VERSION } from "./lib/prompt.ts";
import { healthCheck } from "./lib/providers.ts";
import { AI_PROVIDERS, AiError, type AiProviderId, PROVIDER_LABELS, resolveProviderSettings, SECRET_NAMES } from "./lib/types.ts";

import { parseAllowedOrigins, withCors } from "../_shared/http/cors.ts";

const CORS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

type Actor = { kind: "cron" } | { kind: "user"; id: string; admin: boolean };

async function authorize(req: Request, db: SupabaseClient): Promise<{ ok: true; actor: Actor } | { ok: false; status: number; error: string }> {
  const header = req.headers.get("x-cron-secret");
  if (header) {
    const cronSecret = Deno.env.get("CRON_SECRET");
    if (cronSecret && timingSafeEqual(header, cronSecret)) return { ok: true, actor: { kind: "cron" } };
    const { data: valid } = await db.rpc("verify_cron_secret", { _secret: header });
    if (valid === true) return { ok: true, actor: { kind: "cron" } };
    return { ok: false, status: 401, error: "Secret de tâche planifiée invalide." };
  }
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { ok: false, status: 401, error: "Authentification requise." };
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return { ok: false, status: 401, error: "Session invalide ou expirée." };
  const { data: role } = await db.from("user_roles").select("role").eq("user_id", data.user.id).eq("role", "admin").maybeSingle();
  return { ok: true, actor: { kind: "user", id: data.user.id, admin: !!role } };
}

interface ProviderRow {
  id: AiProviderId;
  enabled: boolean;
  model: string | null;
  settings: unknown;
}

async function aiProviders(db: SupabaseClient): Promise<ProviderRow[]> {
  const { data, error } = await db.from("provider_status").select("id, enabled, model, settings").eq("kind", "ai");
  if (error) throw new Error(error.message);
  return ((data ?? []) as ProviderRow[]).filter((p) => (AI_PROVIDERS as readonly string[]).includes(p.id));
}

const settingsOf = (p: ProviderRow) => resolveProviderSettings(p.id, { ...((p.settings as object) ?? {}), ...(p.model ? { model: p.model } : {}) });
const keyOf = (p: AiProviderId) => Deno.env.get(SECRET_NAMES[p])?.trim() || null;

// ─── Test de connexion ──────────────────────────────────────────────
async function jobHealth(db: SupabaseClient, actor: Actor, body: Record<string, unknown>) {
  const rows = await aiProviders(db);
  const requested = typeof body.provider === "string" ? body.provider : null;
  if (requested && !rows.some((r) => r.id === requested)) return json({ error: `Fournisseur d'IA inconnu : ${requested}` }, 400);
  // Un administrateur peut tester un fournisseur désactivé avant de l'activer
  const targets = rows.filter((r) => (requested ? r.id === requested : r.enabled));
  const results = [];
  for (const p of targets) {
    const settings = settingsOf(p);
    const key = keyOf(p.id);
    const base = {
      _provider: p.id,
      _model: settings.model,
      _requested_by: actor.kind === "user" ? actor.id : null,
      _trigger: actor.kind === "cron" ? "cron" : "admin",
    };
    if (!key) {
      const message = `${SECRET_NAMES[p.id]} absente de Supabase Secrets : ajoutez-la puis relancez le test.`;
      await db.rpc("ai_record_health", {
        ...base,
        _ok: false,
        _model_available: false,
        _latency_ms: null,
        _http_status: null,
        _error_kind: "missing_config",
        _error: message,
      });
      results.push({ provider: p.id, state: "missing_config", message });
      continue;
    }
    const t0 = Date.now();
    try {
      const r = await healthCheck(p.id, key, settings.model, fetch);
      const latency = Date.now() - t0;
      await db.rpc("ai_record_health", {
        ...base,
        _ok: true,
        _model_available: r.modelAvailable,
        _latency_ms: latency,
        _http_status: 200,
        _error_kind: null,
        _error: null,
      });
      results.push({
        provider: p.id,
        state: r.modelAvailable ? "connected" : "error",
        latencyMs: latency,
        modelsCount: r.modelsCount,
        modelAvailable: r.modelAvailable,
        // Aide au choix d'un modèle disponible (identifiants publics, aucun secret)
        models: r.modelAvailable ? undefined : r.models.slice(0, 60),
      });
    } catch (e) {
      const err = e instanceof AiError ? e : new AiError(String(e), "unavailable");
      await db.rpc("ai_record_health", {
        ...base,
        _ok: false,
        _model_available: false,
        _latency_ms: Date.now() - t0,
        _http_status: err.httpStatus,
        _error_kind: err.kind,
        _error: err.message,
      });
      results.push({ provider: p.id, state: err.kind === "auth" || err.kind === "bad_request" ? "error" : "unavailable", message: err.message });
    }
  }
  return json({ job: "health", results });
}

// ─── Analyse d'une rencontre ────────────────────────────────────────
function refusal(reason: string, quota: Record<string, unknown> | null) {
  switch (reason) {
    case "cached":
      return null;
    case "running":
      return json({ error: "Une analyse de cette rencontre est déjà en cours. Réessayez dans quelques instants.", reason }, 409);
    case "started":
      return json({ error: "La rencontre a commencé ou est terminée : aucune nouvelle analyse n'est possible.", reason }, 409);
    case "not_found":
      return json({ error: "Rencontre introuvable.", reason }, 404);
    case "self_excluded":
      return json({ error: "Auto-exclusion active : les analyses sont suspendues.", reason }, 403);
    case "daily_limit":
      return json({ error: "Limite d'utilisation quotidienne atteinte : les analyses reprendront demain (minuit UTC).", reason }, 403);
    case "suspended":
      return json({ error: "Compte suspendu : les analyses sont indisponibles.", reason }, 403);
    case "quota_exceeded":
      return Number(quota?.limit ?? 0) === 0
        ? json({ error: "Les analyses IA sont disponibles à partir de l'offre Starter.", reason: "plan_required" }, 403)
        : json(
            { error: `Quota journalier d'analyses IA atteint (${quota?.used}/${quota?.limit}). Il se renouvelle à minuit UTC.`, reason, quota },
            429,
          );
    default:
      return json({ error: "Analyse refusée.", reason }, 400);
  }
}

function serializeOutcomes(outcomes: ProviderOutcome[]) {
  const outputs = outcomes.map((o) => {
    const usage = totalUsage(o);
    const last = o.attempts.at(-1);
    return {
      provider: o.provider,
      model: o.model,
      served_model: last?.servedModel ?? null,
      status: o.status,
      analysis: o.analysis,
      warnings: o.warnings,
      error: o.errorKind ? USER_ERROR_MESSAGES[o.errorKind] : null,
      error_detail: o.error,
      error_kind: o.errorKind,
      latency_ms: o.latencyMs,
      attempts: Math.max(1, o.attempts.length),
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cost_usd: usage.costUsd,
    };
  });
  const calls = outcomes.flatMap((o) =>
    o.attempts.map((a) => ({
      provider: o.provider,
      model: o.model,
      served_model: a.servedModel,
      attempt: a.attempt,
      status: a.status,
      error_kind: a.errorKind,
      http_status: a.httpStatus,
      latency_ms: a.latencyMs,
      input_tokens: a.usage.inputTokens,
      output_tokens: a.usage.outputTokens,
      cost_usd: a.costUsd,
      error: a.error,
    })),
  );
  return { outputs, calls };
}

function failedOutcome(provider: AiProviderId, model: string, kind: "missing_config" | "unavailable", detail: string): ProviderOutcome {
  return {
    provider,
    model,
    status: "error",
    analysis: null,
    warnings: [],
    error: detail,
    errorKind: kind,
    latencyMs: 0,
    attempts: [],
  };
}

async function jobAnalyze(db: SupabaseClient, actor: Actor, body: Record<string, unknown>) {
  const matchId = typeof body.match_id === "string" ? body.match_id : "";
  if (!UUID.test(matchId)) return json({ error: "Identifiant de rencontre invalide." }, 400);
  const force = body.force === true && (actor.kind === "cron" || actor.admin);

  // Vérifications sans coût avant toute consommation de quota
  const rows = (await aiProviders(db)).filter((p) => p.enabled);
  if (!rows.length)
    return json(
      { error: "Aucune IA n'est activée. Un administrateur doit configurer et activer au moins un fournisseur.", reason: "no_provider" },
      409,
    );
  const withKey = rows.filter((p) => keyOf(p.id));
  if (!withKey.length) {
    return json({ error: "Aucune clé d'API n'est configurée pour les IA activées (Supabase Secrets).", reason: "no_provider" }, 409);
  }

  const { data: begin, error: e1 } = await db.rpc("ai_begin_analysis", {
    _match_id: matchId,
    _user: actor.kind === "user" ? actor.id : null,
    _trigger: actor.kind === "user" ? "user" : "cron",
    _force: force,
  });
  if (e1) throw new Error(e1.message);
  if (!begin.ok) {
    if (begin.reason === "cached") return json({ job: "analyze", status: "cached", analysis_run_id: begin.analysis_run_id });
    return refusal(begin.reason, begin.quota ?? null)!;
  }
  const runId: string = begin.analysis_run_id;

  let outcomes: ProviderOutcome[];
  try {
    const { data: raw, error: e2 } = await db.rpc("ai_match_context", { _match_id: matchId });
    if (e2) throw new Error(e2.message);
    const { context } = buildPromptContext(raw);
    const jobs: ProviderJob[] = withKey.map((p) => ({ provider: p.id, key: keyOf(p.id)!, settings: settingsOf(p) }));
    const missing = rows
      .filter((p) => !keyOf(p.id))
      .map((p) => failedOutcome(p.id, settingsOf(p).model, "missing_config", `${SECRET_NAMES[p.id]} absente de Supabase Secrets.`));
    outcomes = [...(await runAll(jobs, context, fetch)), ...missing];
  } catch (e) {
    const detail = `Orchestrateur : ${e instanceof Error ? e.message : String(e)}`;
    outcomes = rows.map((p) => failedOutcome(p.id, settingsOf(p).model, "unavailable", detail));
  }

  const { outputs, calls } = serializeOutcomes(outcomes);
  const { data: saved, error: e3 } = await db.rpc("ai_finish_analysis", {
    _run_id: runId,
    _prompt_version: PROMPT_VERSION,
    _outputs: outputs,
    _calls: calls,
  });
  if (e3) throw new Error(e3.message);

  return json({
    job: "analyze",
    status: saved.status,
    analysis_run_id: runId,
    quota_refunded: saved.quota_refunded,
    quota: begin.quota ?? null,
    providers: outputs.map((o) => ({ provider: o.provider, label: PROVIDER_LABELS[o.provider], status: o.status, error: o.error })),
  });
}

const handleRequest = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Configuration serveur incomplète." }, 500);
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Corps JSON invalide." }, 400);
  }
  const auth = await authorize(req, db);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  try {
    if (body.job === "health") {
      if (auth.actor.kind === "user" && !auth.actor.admin) return json({ error: "Réservé aux administrateurs." }, 403);
      return await jobHealth(db, auth.actor, body);
    }
    if (body.job === "analyze") return await jobAnalyze(db, auth.actor, body);
    return json({ error: "Tâche inconnue. Valeurs possibles : health, analyze." }, 400);
  } catch (e) {
    console.error("ai-orchestrator", e instanceof Error ? e.message : e);
    return json({ error: "Erreur interne de l'orchestrateur. Consultez le journal des appels." }, 500);
  }
};

Deno.serve(withCors(handleRequest, parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"))));
