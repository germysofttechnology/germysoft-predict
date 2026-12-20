/**
 * GermySoft-Predict — Edge Function « stats-engine »
 *
 * Tâches (champ « job » du corps JSON) :
 *   status   État du moteur : version, composants, paramètres, compétitions prêtes, dernières exécutions
 *   run      Exécute le moteur pour une compétition (« competition » : code), ou pour toutes les
 *            compétitions ayant des rencontres à venir, dans la limite du budget de calcul
 *
 * Autorisation : administrateur connecté (JWT) ou tâche planifiée (en-tête x-cron-secret).
 * Le moteur n'appelle aucun service externe : il travaille sur les résultats en base.
 */
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { ENGINE_COMPONENTS, ENGINE_VERSION, runEngine } from "../_shared/engine/index.ts";
import { buildOutputs, parseTrainingData, runStatus } from "./lib/build.ts";

type Job = "status" | "run";
const JOBS: Job[] = ["status", "run"];
/** Budget de calcul par requête (les Edge Functions sont limitées à 2 s de CPU). */
const COMPUTE_BUDGET_MS = 1200;

import { parseAllowedOrigins, withCors } from "../_shared/http/cors.ts";

const CORS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function authorize(
  req: Request,
  db: SupabaseClient,
): Promise<{ ok: true; actor: string | null } | { ok: false; status: number; error: string }> {
  const header = req.headers.get("x-cron-secret");
  if (header) {
    const cronSecret = Deno.env.get("CRON_SECRET");
    if (cronSecret && timingSafeEqual(header, cronSecret)) return { ok: true, actor: null };
    const { data: valid } = await db.rpc("verify_cron_secret", { _secret: header });
    if (valid === true) return { ok: true, actor: null };
    return { ok: false, status: 401, error: "Secret de tâche planifiée invalide." };
  }
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { ok: false, status: 401, error: "Authentification requise." };
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return { ok: false, status: 401, error: "Session invalide ou expirée." };
  const { data: role } = await db.from("user_roles").select("role").eq("user_id", data.user.id).eq("role", "admin").maybeSingle();
  if (!role) return { ok: false, status: 403, error: "Réservé aux administrateurs." };
  return { ok: true, actor: data.user.id };
}

async function engineSettings(db: SupabaseClient) {
  const { data } = await db.from("provider_status").select("settings").eq("id", "germysoft-stats").single();
  return (data?.settings ?? {}) as Record<string, unknown>;
}

/** Compétitions ayant des rencontres programmées dans l'horizon du moteur. */
async function competitionsWithFixtures(db: SupabaseClient, horizonDays: number): Promise<string[]> {
  const { data, error } = await db
    .from("matches")
    .select("competition:competitions(code)")
    .eq("status", "scheduled")
    .gt("kickoff_at", new Date().toISOString())
    .lte("kickoff_at", new Date(Date.now() + horizonDays * 86_400_000).toISOString());
  if (error) throw new Error(error.message);
  // deno-lint-ignore no-explicit-any
  return [...new Set((data ?? []).map((r: any) => r.competition?.code).filter(Boolean))] as string[];
}

async function runCompetition(db: SupabaseClient, code: string, trigger: "cron" | "manual", actor: string | null) {
  const settings = await engineSettings(db);
  const horizonDays = Math.min(7, Math.max(1, Number(settings.horizonDays ?? 4)));
  const { data: raw, error } = await db.rpc("engine_training_data", { _competition_code: code, _horizon_days: horizonDays });
  if (error) throw new Error(error.message);

  const input = parseTrainingData(raw);
  let result;
  try {
    result = runEngine({ history: input.history, fixtures: input.fixtures, settings: input.settings, extraModels: input.extraModels });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.rpc("ingest_engine_run", {
      _competition_code: code,
      _trigger: trigger,
      _requested_by: actor,
      _run: { engineVersion: ENGINE_VERSION, status: "failed", error: message, quality: {}, validation: {}, timings: {} },
      _outputs: [],
    });
    throw e;
  }

  const outputs = buildOutputs(result, input.fixtures, input.odds);
  const status = runStatus(result);
  const published = result.fixtures.filter((f) => f.status === "published").length;
  const { data: saved, error: e2 } = await db.rpc("ingest_engine_run", {
    _competition_code: code,
    _trigger: trigger,
    _requested_by: actor,
    _run: {
      engineVersion: result.engineVersion,
      status,
      settings: result.settings,
      quality: result.quality,
      validation: result.validation,
      parameters: result.parameters,
      timings: result.timings,
      fixturesTotal: result.fixtures.length,
      fixturesPublished: published,
      error: null,
    },
    _outputs: outputs,
  });
  if (e2) throw new Error(e2.message);
  if (actor) {
    await db.from("audit_logs").insert({
      actor_id: actor,
      action: "engine.run",
      entity_type: "competition",
      entity_id: code,
      details: { status, published, fixtures: result.fixtures.length },
    });
  }
  return {
    competition: code,
    status,
    history: result.quality.kept,
    fixtures: result.fixtures.length,
    published,
    validation: {
      available: result.validation.available,
      passed: result.validation.passed,
      reason: result.validation.reason ?? null,
      logLoss: result.validation.ensemble?.logLoss ?? null,
      baselineLogLoss: result.validation.baseline?.logLoss ?? null,
    },
    computeMs: result.timings.total,
    saved,
  };
}

const handleRequest = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  if (!url || !serviceKey) return json({ error: "Configuration serveur incomplète." }, 500);
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const auth = await authorize(req, db);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  // deno-lint-ignore no-explicit-any
  const body: any = await req.json().catch(() => ({}));
  const job = body?.job as Job;
  if (!JOBS.includes(job)) return json({ error: `Tâche inconnue. Valeurs possibles : ${JOBS.join(", ")}.` }, 400);
  const trigger = auth.actor ? "manual" : "cron";

  try {
    const settings = await engineSettings(db);
    const horizonDays = Math.min(7, Math.max(1, Number(settings.horizonDays ?? 4)));

    if (job === "status") {
      const [competitions, runs] = await Promise.all([
        competitionsWithFixtures(db, horizonDays),
        db
          .from("engine_runs")
          .select("id, status, created_at, fixtures_total, fixtures_published, competition:competitions(code, name)")
          .order("created_at", { ascending: false })
          .limit(10),
      ]);
      return json({
        engineVersion: ENGINE_VERSION,
        components: ENGINE_COMPONENTS,
        settings,
        competitionsWithFixtures: competitions,
        recentRuns: runs.data ?? [],
      });
    }

    // job === "run"
    if (body?.competition) return json(await runCompetition(db, String(body.competition), trigger, auth.actor));

    const queue = await competitionsWithFixtures(db, horizonDays);
    const results = [];
    let spent = 0;
    while (queue.length && spent < COMPUTE_BUDGET_MS) {
      const code = queue.shift()!;
      try {
        const r = await runCompetition(db, code, trigger, auth.actor);
        spent += r.computeMs ?? 0;
        results.push(r);
      } catch (e) {
        results.push({ competition: code, status: "failed", error: e instanceof Error ? e.message : String(e) });
      }
    }
    return json({ results, remaining: queue });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
};

Deno.serve(withCors(handleRequest, parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"))));
