/**
 * GermySoft-Predict — Edge Function « sports-sync »
 *
 * Tâches (champ « job » du corps JSON) :
 *   health            Teste réellement chaque fournisseur (données sportives et cotes)
 *   map-competitions  Associe nos compétitions aux identifiants du fournisseur (correspondance exacte uniquement)
 *   fixtures          Calendrier : de la veille à J+days (7 par défaut, 14 max)
 *   results           Scores et statuts de la veille et du jour
 *   standings         Classements des compétitions associées
 *   odds              Cotes (The Odds API) rapprochées des matchs à venir
 *   live              Matchs en cours : score, statut, minute et phase (planifiée seulement pendant les matchs,
 *                     dans le budget journalier fixé par l'administrateur)
 *   history           Saisons complètes (apprentissage du moteur) : « competition » + « seasons » (1 à 3),
 *                     ou, sans compétition, les « limit » compétitions dont l'historique est le plus ancien
 *
 * Autorisation : administrateur connecté (JWT) ou tâche planifiée (en-tête x-cron-secret).
 * Les clés des fournisseurs sont lues dans les secrets Supabase, jamais ailleurs.
 * Sans fournisseur actif, les tâches planifiées s'arrêtent sans appel externe.
 */
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createHttpClient } from "./lib/http.ts";
import { apiFootballAdapter } from "./lib/apiFootball.ts";
import { footballDataAdapter } from "./lib/footballData.ts";
import { sportmonksAdapter } from "./lib/sportmonks.ts";
import { theOddsApiAdapter } from "./lib/theOddsApi.ts";
import { pickExactCandidate, SEARCH_HINTS } from "./lib/hints.ts";
import { findMatch } from "./lib/matching.ts";
import { ProviderError, type CompetitionRef, type HealthResult, type NormalizedFixture, type SportsAdapter } from "./lib/types.ts";

type Job = "health" | "map-competitions" | "fixtures" | "results" | "standings" | "odds" | "history" | "live";
const JOBS: Job[] = ["health", "map-competitions", "fixtures", "results", "standings", "odds", "history", "live"];

import { parseAllowedOrigins, withCors } from "../_shared/http/cors.ts";

const CORS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const http = createHttpClient({ timeoutMs: 15_000, retries: 2 });
const SPORTS: Record<string, SportsAdapter> = {
  "api-football": apiFootballAdapter(http),
  "football-data": footballDataAdapter(http),
  sportmonks: sportmonksAdapter(http),
};
const odds = theOddsApiAdapter(http);

const today = () => new Date().toISOString().slice(0, 10);
const shiftDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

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
  // Tâches planifiées : secret généré en base (verify_cron_secret) ou secret d'environnement facultatif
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

async function setStatus(db: SupabaseClient, id: string, patch: Record<string, unknown>) {
  await db.from("provider_status").update(patch).eq("id", id);
}

/** Met à jour le statut après un appel réel au fournisseur (succès ou échec). */
async function recordOutcome(db: SupabaseClient, id: string, started: number, result: { ok: true; detail: string } | { ok: false; error: unknown }) {
  const now = new Date().toISOString();
  if (result.ok) {
    await setStatus(db, id, {
      state: "connected",
      last_checked_at: now,
      last_latency_ms: Date.now() - started,
      last_error: null,
      message: result.detail,
    });
  } else {
    const e = result.error;
    const kind = e instanceof ProviderError ? e.kind : "unavailable";
    await setStatus(db, id, {
      state: kind === "rate_limit" || kind === "unavailable" ? "unavailable" : "error",
      last_checked_at: now,
      last_latency_ms: Date.now() - started,
      last_error: e instanceof Error ? e.message : String(e),
    });
  }
}

async function startRun(db: SupabaseClient, provider: string, job: string) {
  const { data } = await db.from("sync_runs").insert({ provider_id: provider, job, status: "running" }).select("id").single();
  return data?.id as number | undefined;
}

async function finishRun(db: SupabaseClient, id: number | undefined, status: "success" | "partial" | "failed", items: number, error?: string) {
  if (id)
    await db
      .from("sync_runs")
      .update({ status, items_processed: items, error: error ?? null, finished_at: new Date().toISOString() })
      .eq("id", id);
}

async function audit(db: SupabaseClient, actor: string | null, action: string, details: Record<string, unknown>) {
  if (actor) await db.from("audit_logs").insert({ actor_id: actor, action, entity_type: "sync", details });
}

async function activeSportsProvider(db: SupabaseClient) {
  const { data } = await db.from("provider_status").select("id, enabled").eq("kind", "sports_data").eq("enabled", true).maybeSingle();
  return data?.id as string | undefined;
}

async function mappedCompetitions(db: SupabaseClient, provider: string): Promise<CompetitionRef[]> {
  const { data, error } = await db.from("competitions").select("id, code, name, country, provider_refs").eq("active", true);
  if (error) throw new Error(error.message);
  return (data ?? [])
    .filter((c) => c.provider_refs?.[provider])
    .map((c) => ({ id: c.id, code: c.code, name: c.name, country: c.country, externalId: String(c.provider_refs[provider]) }));
}

function secretFor(provider: string) {
  const name = provider === "the-odds-api" ? odds.secretName : SPORTS[provider]?.secretName;
  return { name, value: name ? Deno.env.get(name) : undefined };
}

// ─── Tâches ──────────────────────────────────────────────────────────

async function jobHealth(db: SupabaseClient, only?: string) {
  const { data } = await db.from("provider_status").select("id, kind").in("kind", ["sports_data", "odds"]);
  const targets = (data ?? []).filter((p) => !only || p.id === only);
  const results: Record<string, unknown> = {};
  for (const p of targets) {
    const secret = secretFor(p.id);
    if (!secret.value) {
      await setStatus(db, p.id, { state: "missing_config", message: `Ajoutez le secret ${secret.name} dans Supabase (Edge Functions › Secrets).` });
      results[p.id] = { state: "missing_config" };
      continue;
    }
    const started = Date.now();
    try {
      const h: HealthResult = p.id === "the-odds-api" ? await odds.health(secret.value) : await SPORTS[p.id].health(secret.value);
      await recordOutcome(db, p.id, started, { ok: true, detail: h.detail + (h.remaining != null ? ` (quota restant : ${h.remaining})` : "") });
      results[p.id] = { state: "connected", detail: h.detail, remaining: h.remaining ?? null };
    } catch (e) {
      await recordOutcome(db, p.id, started, { ok: false, error: e });
      results[p.id] = { state: "error", error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { results };
}

async function jobMapCompetitions(db: SupabaseClient, provider: string, key: string, actor: string | null) {
  const { data, error } = await db.from("competitions").select("id, code, name, country, provider_refs").eq("active", true);
  if (error) throw new Error(error.message);
  const mapped: { code: string; externalId: string; name: string }[] = [];
  const unmapped: { code: string; reason: string; candidates: unknown[] }[] = [];
  const oddsKeys = provider === "the-odds-api" ? await odds.sportKeys(key) : [];

  for (const c of data ?? []) {
    if (c.provider_refs?.[provider]) continue;
    const hint = SEARCH_HINTS[c.code]?.[provider as keyof (typeof SEARCH_HINTS)[string]];
    if (!hint) {
      unmapped.push({ code: c.code, reason: "Compétition non couverte par ce fournisseur (aucun indice connu).", candidates: [] });
      continue;
    }
    let externalId: string | null = null;
    let label = "";
    let candidates: { externalId: string; name: string; country: string | null }[] = [];
    if (provider === "the-odds-api") {
      const k = oddsKeys.find((s) => s.key === hint.code);
      if (k) [externalId, label] = [k.key, k.title];
    } else if (provider === "football-data") {
      candidates = await SPORTS[provider].searchCompetition(key, hint);
      if (candidates.length === 1) [externalId, label] = [candidates[0].externalId, candidates[0].name];
    } else {
      candidates = await SPORTS[provider].searchCompetition(key, hint);
      const exact = pickExactCandidate(candidates, hint);
      if (exact) [externalId, label] = [exact.externalId, exact.name];
    }
    if (externalId) {
      await db
        .from("competitions")
        .update({ provider_refs: { ...(c.provider_refs ?? {}), [provider]: externalId } })
        .eq("id", c.id);
      mapped.push({ code: c.code, externalId, name: label });
    } else {
      unmapped.push({
        code: c.code,
        reason: candidates.length
          ? "Plusieurs résultats ou aucun résultat exact : choisissez manuellement."
          : "Introuvable chez ce fournisseur avec cette clé.",
        candidates: candidates.slice(0, 8),
      });
    }
  }
  await audit(db, actor, "sync.map_competitions", { provider, mapped: mapped.length, unmapped: unmapped.length });
  return { mapped, unmapped };
}

async function jobFixtures(db: SupabaseClient, provider: string, key: string, from: string, to: string) {
  const comps = await mappedCompetitions(db, provider);
  if (!comps.length) return { skipped: true, reason: "Aucune compétition associée à ce fournisseur : lancez d'abord « map-competitions »." };
  const fixtures = await SPORTS[provider].fixtures(key, comps, from, to);
  const { data, error } = await db.rpc("ingest_fixtures", { _provider: provider, _fixtures: fixtures });
  if (error) throw new Error(`Import impossible : ${error.message}`);
  return { from, to, fetched: fixtures.length, ...(data as Record<string, unknown>), match_ids: undefined };
}

async function jobLive(db: SupabaseClient, provider: string, key: string) {
  const comps = await mappedCompetitions(db, provider);
  if (!comps.length) return { skipped: true, reason: "Aucune compétition associée à ce fournisseur." };
  const adapter = SPORTS[provider];
  let fixtures: NormalizedFixture[];
  if (adapter.live) {
    fixtures = await adapter.live(key, comps);
    // Matchs encore « en cours » chez nous mais absents du flux : récupérer leur état final
    const { data: stale, error } = await db.from("matches").select("provider_refs").eq("status", "live").limit(200);
    if (error) throw new Error(error.message);
    const seen = new Set(fixtures.map((f) => f.external_id));
    const missing = (stale ?? [])
      .map((m) => (m.provider_refs as Record<string, string> | null)?.[provider])
      .filter((id): id is string => Boolean(id) && !seen.has(id as string));
    if (missing.length && adapter.byIds) fixtures.push(...(await adapter.byIds(key, comps, missing.slice(0, 40))));
  } else {
    // Fournisseur sans flux en direct : matchs du jour (et de la veille juste après minuit)
    const from = new Date().getUTCHours() < 4 ? shiftDays(-1) : today();
    fixtures = await adapter.fixtures(key, comps, from, today());
  }
  const { data, error } = await db.rpc("ingest_fixtures", { _provider: provider, _fixtures: fixtures });
  if (error) throw new Error(`Import impossible : ${error.message}`);
  const states = fixtures
    .filter((f) => f.status === "live")
    .map((f) => ({ external_id: f.external_id, elapsed: f.elapsed ?? null, phase: f.live_phase ?? null }));
  const { data: updated, error: e2 } = await db.rpc("ingest_live_state", { _provider: provider, _rows: states });
  if (e2) throw new Error(`État en direct non enregistré : ${e2.message}`);
  return {
    fetched: fixtures.length,
    live: states.length,
    live_state_updated: Number(updated ?? 0),
    ...(data as Record<string, unknown>),
    match_ids: undefined,
  };
}

async function jobHistory(db: SupabaseClient, provider: string, key: string, options: { competition?: string; seasons?: number; limit?: number }) {
  const comps = await mappedCompetitions(db, provider);
  if (!comps.length) return { skipped: true, reason: "Aucune compétition associée à ce fournisseur : lancez d'abord « map-competitions »." };
  const { data: synced } = await db
    .from("competitions")
    .select("code, history_synced_at")
    .in(
      "code",
      comps.map((c) => c.code),
    );
  const lastSync = new Map((synced ?? []).map((r) => [r.code as string, r.history_synced_at as string | null]));

  let targets: CompetitionRef[];
  if (options.competition) {
    targets = comps.filter((c) => c.code === options.competition);
    if (!targets.length) return { skipped: true, reason: `Compétition « ${options.competition} » non associée à ce fournisseur.` };
  } else {
    const limit = Math.min(5, Math.max(1, Number(options.limit ?? 2)));
    targets = [...comps].sort((a, b) => (lastSync.get(a.code) ?? "").localeCompare(lastSync.get(b.code) ?? "")).slice(0, limit);
  }

  let inserted = 0;
  let updated = 0;
  const report: Record<string, unknown> = {};
  for (const c of targets) {
    // Premier import : saison en cours et précédente ; ensuite, la saison en cours suffit
    const seasons = Math.min(3, Math.max(1, Number(options.seasons ?? (lastSync.get(c.code) ? 1 : 2))));
    try {
      const res = await SPORTS[provider].history(key, c, seasons);
      let ins = 0;
      let upd = 0;
      for (let i = 0; i < res.fixtures.length; i += 250) {
        const { data, error } = await db.rpc("ingest_fixtures", { _provider: provider, _fixtures: res.fixtures.slice(i, i + 250) });
        if (error) throw new Error(`Import impossible : ${error.message}`);
        ins += Number((data as Record<string, unknown>)?.inserted ?? 0);
        upd += Number((data as Record<string, unknown>)?.updated ?? 0);
      }
      inserted += ins;
      updated += upd;
      await db.from("competitions").update({ history_synced_at: new Date().toISOString() }).eq("code", c.code);
      report[c.code] = {
        seasons: res.seasons,
        fetched: res.fixtures.length,
        finished: res.fixtures.filter((f) => f.status === "finished").length,
        inserted: ins,
        updated: upd,
      };
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "rate_limit") {
        report[c.code] = { error: e.message };
        break;
      }
      report[c.code] = { error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { inserted, updated, report };
}

async function jobStandings(db: SupabaseClient, provider: string, key: string) {
  const comps = await mappedCompetitions(db, provider);
  const report: Record<string, unknown> = {};
  let total = 0;
  for (const c of comps) {
    try {
      const s = await SPORTS[provider].standings(key, c);
      if (!s) {
        report[c.code] = "classement non disponible chez ce fournisseur";
        continue;
      }
      const { data, error } = await db.rpc("ingest_standings", { _provider: provider, _competition_code: c.code, _season: s.season, _rows: s.rows });
      if (error) throw new Error(error.message);
      report[c.code] = `${data} équipes (saison ${s.season})`;
      total += Number(data ?? 0);
    } catch (e) {
      if (e instanceof ProviderError && (e.kind === "auth" || e.kind === "rate_limit")) throw e;
      report[c.code] = `erreur : ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return { total, report };
}

async function jobOdds(db: SupabaseClient, key: string) {
  const comps = await mappedCompetitions(db, "the-odds-api");
  if (!comps.length) return { skipped: true, reason: "Aucune compétition associée à The Odds API : lancez « map-competitions »." };
  const report: Record<string, unknown> = {};
  let inserted = 0;
  let remaining: number | null = null;
  for (const c of comps) {
    const { events, remaining: rem } = await odds.odds(key, c.externalId);
    remaining = rem;
    const { data: matches, error } = await db
      .from("matches")
      .select("id, kickoff_at, home:teams!matches_home_team_id_fkey(name), away:teams!matches_away_team_id_fkey(name)")
      .eq("competition_id", c.id)
      .in("status", ["scheduled", "live"])
      .gte("kickoff_at", new Date(Date.now() - 3 * 3_600_000).toISOString())
      .lte("kickoff_at", new Date(Date.now() + 10 * 86_400_000).toISOString());
    if (error) throw new Error(error.message);
    // deno-lint-ignore no-explicit-any
    const candidates = (matches ?? []).map((m: any) => ({
      id: m.id,
      kickoff_at: m.kickoff_at,
      home_name: m.home?.name ?? "",
      away_name: m.away?.name ?? "",
    }));
    const rows: Record<string, unknown>[] = [];
    const unmatched: string[] = [];
    for (const ev of events) {
      const found = findMatch(ev, candidates);
      if (!found) {
        unmatched.push(`${ev.home_team} – ${ev.away_team}`);
        continue;
      }
      for (const q of ev.quotes) rows.push({ match_id: found.match.id, ...q });
    }
    if (rows.length) {
      const { data, error: e2 } = await db.rpc("ingest_odds", { _source: "the-odds-api", _rows: rows });
      if (e2) throw new Error(e2.message);
      inserted += Number(data ?? 0);
    }
    report[c.code] = { events: events.length, matched: events.length - unmatched.length, unmatched };
  }
  return { inserted, remaining, report };
}

// ─── Point d'entrée ─────────────────────────────────────────────────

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

  if (job === "health") return json(await jobHealth(db, body?.provider));

  // Fournisseur concerné : cotes pour « odds », sinon le fournisseur sportif actif (ou celui demandé pour la correspondance)
  let provider: string | undefined;
  if (job === "odds") {
    const { data } = await db.from("provider_status").select("enabled").eq("id", "the-odds-api").single();
    provider = data?.enabled ? "the-odds-api" : undefined;
  } else if (job === "map-competitions" && body?.provider) {
    provider = String(body.provider);
  } else {
    provider = await activeSportsProvider(db);
  }
  if (!provider) {
    return json({ skipped: true, reason: job === "odds" ? "The Odds API n'est pas activé." : "Aucun fournisseur de données sportives actif." });
  }

  const secret = secretFor(provider);
  if (!secret.name) return json({ error: `Fournisseur inconnu : ${provider}` }, 400);
  if (!secret.value) {
    await setStatus(db, provider, { state: "missing_config", message: `Ajoutez le secret ${secret.name} dans Supabase (Edge Functions › Secrets).` });
    return json({ error: `Secret ${secret.name} absent : configuration requise.`, setupRequired: true }, 412);
  }

  const runId = await startRun(db, provider, job);
  const started = Date.now();
  try {
    let result: Record<string, unknown>;
    if (job === "map-competitions") result = await jobMapCompetitions(db, provider, secret.value, auth.actor);
    else if (job === "fixtures") {
      const days = Math.min(14, Math.max(1, Number(body?.days ?? 7)));
      result = await jobFixtures(db, provider, secret.value, shiftDays(-1), shiftDays(days));
    } else if (job === "results") result = await jobFixtures(db, provider, secret.value, shiftDays(-1), today());
    else if (job === "live") result = await jobLive(db, provider, secret.value);
    else if (job === "standings") result = await jobStandings(db, provider, secret.value);
    else if (job === "history")
      result = await jobHistory(db, provider, secret.value, { competition: body?.competition, seasons: body?.seasons, limit: body?.limit });
    else result = await jobOdds(db, secret.value);

    const items =
      Number(result.inserted ?? 0) +
      Number(result.updated ?? 0) +
      Number(result.total ?? 0) +
      (Array.isArray(result.mapped) ? result.mapped.length : 0);
    await finishRun(db, runId, result.skipped ? "partial" : "success", items);
    // Le statut « connecté » n'est mis à jour que si un appel réel au fournisseur a eu lieu
    if (!result.skipped) await recordOutcome(db, provider, started, { ok: true, detail: `Dernière synchronisation « ${job} » réussie.` });
    if (auth.actor) await audit(db, auth.actor, `sync.${job}`, { provider, items });
    return json({ job, provider, ...result });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await finishRun(db, runId, "failed", 0, message);
    if (e instanceof ProviderError) await recordOutcome(db, provider, started, { ok: false, error: e });
    return json({ job, provider, error: message }, e instanceof ProviderError && e.kind === "auth" ? 502 : 500);
  }
};

Deno.serve(withCors(handleRequest, parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"))));
