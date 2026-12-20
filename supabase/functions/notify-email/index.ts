/**
 * GermySoft-Predict — Edge Function « notify-email » (Phase 8)
 *
 * Tâches (champ « job ») :
 *   dispatch  Envoie les notifications en attente (préférence « e-mail » des utilisateurs). Tâche planifiée.
 *   health    Test de connexion réel à Resend (liste des domaines, aucun e-mail envoyé). Administrateur.
 *   test      Envoie un e-mail d'essai à l'administrateur connecté. Administrateur.
 *
 * Autorisation : administrateur connecté (JWT) ou tâche planifiée (en-tête x-cron-secret).
 * La clé RESEND_API_KEY est lue dans Supabase Secrets et n'est jamais renvoyée ni journalisée.
 */
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { dispatch, EmailError, parseEmailSettings, type PendingEmail, renderEmail, resendHealth, sendEmail } from "./lib/email.ts";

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

type Actor = { kind: "cron" } | { kind: "admin"; id: string; email: string | null };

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
  if (!role) return { ok: false, status: 403, error: "Réservé aux administrateurs." };
  return { ok: true, actor: { kind: "admin", id: data.user.id, email: data.user.email ?? null } };
}

const handleRequest = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Configuration Supabase incomplète." }, 500);
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const auth = await authorize(req, db);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  const body = (await req.json().catch(() => ({}))) as { job?: string };
  const job = body.job ?? "dispatch";
  if (!["dispatch", "health", "test"].includes(job)) return json({ error: "Tâche inconnue : dispatch, health ou test." }, 400);
  if (job !== "dispatch" && auth.actor.kind !== "admin") return json({ error: "Réservé aux administrateurs." }, 403);

  const key = Deno.env.get("RESEND_API_KEY")?.trim() || null;
  const { data: row } = await db.from("app_settings").select("value").eq("key", "email").maybeSingle();
  const settings = parseEmailSettings(row?.value);
  const record = (ok: boolean, latency: number | null, message: string) =>
    db.rpc("email_record_health", { _ok: ok, _latency_ms: latency, _message: message });

  if (!key) {
    const message = "RESEND_API_KEY absente de Supabase Secrets : ajoutez-la puis relancez le test.";
    await record(false, null, message);
    return json({ job, state: "missing_config", message }, job === "dispatch" ? 200 : 412);
  }

  try {
    if (job === "health") {
      const t0 = Date.now();
      const message = await resendHealth(key, settings.from, fetch);
      // « Connecté » seulement si l'envoi est réellement possible (expéditeur renseigné et domaine vérifié)
      await record(Boolean(settings.from), Date.now() - t0, message);
      return json({ job, state: settings.from ? "connected" : "missing_config", message });
    }
    if (!settings.from) {
      const message = "Expéditeur non renseigné : Administration › Alertes et direct.";
      await record(false, null, message);
      return json({ job, state: "missing_config", message }, job === "dispatch" ? 200 : 412);
    }
    if (job === "test") {
      if (auth.actor.kind !== "admin" || !auth.actor.email) return json({ error: "Adresse de l'administrateur inconnue." }, 400);
      const t0 = Date.now();
      const mail = renderEmail(
        {
          id: "test",
          email: auth.actor.email,
          display_name: null,
          kind: "system",
          title: "E-mail d'essai GermySoft-Predict",
          body: "L'envoi des notifications par e-mail fonctionne. Aucun pari n'est jamais placé par GermySoft-Predict.",
          link: "/notifications",
          created_at: new Date().toISOString(),
        },
        settings,
      );
      await sendEmail(key, settings.from, auth.actor.email, mail, fetch);
      await record(true, Date.now() - t0, `E-mail d'essai envoyé à ${auth.actor.email}.`);
      return json({ job, state: "connected", message: `E-mail d'essai envoyé à ${auth.actor.email}.` });
    }
    const result = await dispatch({
      claim: async (limit) => {
        const { data, error } = await db.rpc("email_claim_batch", { _limit: limit });
        if (error) throw new Error(error.message);
        return (data ?? []) as PendingEmail[];
      },
      mark: async (id, ok, error) => {
        await db.rpc("email_mark", { _id: id, _ok: ok, _error: error ?? null });
      },
      release: async (id) => {
        await db.rpc("email_release", { _id: id });
      },
      send: async (n) => {
        await sendEmail(key, settings.from!, n.email!, renderEmail(n, settings), fetch);
      },
      pause: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    if (result.sent > 0) await record(true, null, `${result.sent} e-mail${result.sent > 1 ? "s" : ""} envoyé${result.sent > 1 ? "s" : ""}.`);
    else if (result.stop) await record(false, null, result.stop);
    return json({ job, ...result });
  } catch (e) {
    const err = e instanceof EmailError ? e : new EmailError(e instanceof Error ? e.message : String(e), "unavailable");
    await record(false, null, err.message);
    return json({ job, state: err.kind === "missing_config" ? "missing_config" : "error", message: err.message }, err.kind === "auth" ? 502 : 500);
  }
};

Deno.serve(withCors(handleRequest, parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"))));
