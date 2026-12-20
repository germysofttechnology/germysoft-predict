/**
 * GermySoft-Predict — Edge Function « payments » (Phase 10)
 *
 * Actions (corps JSON, champ « action ») :
 *   checkout   Crée une commande et renvoie la page de paiement du prestataire. Utilisateur connecté.
 *   confirm    Relit le statut d'une commande chez le prestataire (retour après paiement). Titulaire de la commande.
 *   health     Test de connexion réel au prestataire (aucun paiement créé). Administrateur.
 *   reconcile  Vérifie les commandes en attente. Tâche planifiée (x-cron-secret) ou administrateur.
 *
 * Notifications des prestataires : POST /payments?provider=cinetpay|paystack (signature vérifiée, statut relu par l'API).
 * Les clés (CINETPAY_*, PAYSTACK_SECRET_KEY) restent dans Supabase Secrets et ne sont jamais renvoyées ni journalisées.
 */
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type Deps, handleCheckout, handleConfirm, handleHealth, handleReconcile, handleWebhook, type Order } from "./lib/handler.ts";
import { timingSafeEqual } from "./lib/providers.ts";

import { parseAllowedOrigins, withCors } from "../_shared/http/cors.ts";

const CORS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const ORDER_COLUMNS = "id, reference, user_id, plan_id, months, amount_xof, provider, status, created_at";

function makeDeps(db: SupabaseClient, url: string): Deps {
  const must = <T>(r: { data: T; error: { message: string } | null }) => {
    if (r.error) throw new Error(r.error.message);
    return r.data;
  };
  return {
    env: (name) => Deno.env.get(name),
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(20000) }),
    notifyUrl: (provider) => `${url}/functions/v1/payments?provider=${provider}`,
    appUrl: async () => {
      const { data } = await db.from("app_settings").select("value").eq("key", "email").maybeSingle();
      const v = (data?.value as { appUrl?: unknown } | null)?.appUrl;
      return typeof v === "string" && v.startsWith("https://") ? v.replace(/\/+$/, "") : null;
    },
    begin: async (userId, plan, months) =>
      must(await db.rpc("payment_begin", { _user: userId, _plan: plan, _months: months })) as Record<string, unknown>,
    setCheckout: async (orderId, ok, checkoutUrl, providerTx, error) => {
      must(await db.rpc("payment_set_checkout", { _order: orderId, _ok: ok, _checkout_url: checkoutUrl, _provider_tx: providerTx, _error: error }));
    },
    apply: async (order, v, source) =>
      must(
        await db.rpc("payment_apply", {
          _order: order.id,
          _outcome: v.outcome,
          _amount: v.amount,
          _currency: v.currency,
          _provider_tx: v.providerTx,
          _method: v.method,
          _source: source,
          _detail: { code: v.code, message: v.message },
        }),
      ) as Record<string, unknown>,
    orderById: async (id) => must(await db.from("payment_orders").select(ORDER_COLUMNS).eq("id", id).maybeSingle()) as Order | null,
    orderByReference: async (reference) =>
      must(await db.from("payment_orders").select(ORDER_COLUMNS).eq("reference", reference).maybeSingle()) as Order | null,
    toReconcile: async (limit) => (must(await db.rpc("payment_orders_to_reconcile", { _limit: limit })) ?? []) as Order[],
    recordHealth: async (provider, h, missing) => {
      must(
        await db.rpc("payment_record_health", { _provider: provider, _ok: h.ok, _latency_ms: h.latencyMs, _message: h.message, _missing: missing }),
      );
    },
  };
}

async function currentUser(req: Request, db: SupabaseClient) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  return error || !data.user ? null : data.user;
}

async function isAdmin(db: SupabaseClient, userId: string) {
  const { data } = await db.from("user_roles").select("role").eq("user_id", userId).eq("role", "admin").maybeSingle();
  return Boolean(data);
}

async function isCron(req: Request, db: SupabaseClient) {
  const header = req.headers.get("x-cron-secret");
  if (!header) return false;
  const env = Deno.env.get("CRON_SECRET");
  if (env && timingSafeEqual(header, env)) return true;
  const { data } = await db.rpc("verify_cron_secret", { _secret: header });
  return data === true;
}

const handleRequest = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Configuration Supabase incomplète." }, 500);
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const deps = makeDeps(db, url);

  // Notifications des prestataires
  const provider = new URL(req.url).searchParams.get("provider");
  if (provider !== null) {
    if (provider !== "cinetpay" && provider !== "paystack") return json({ error: "Prestataire inconnu." }, 400);
    if (req.method === "GET") return json({ ok: true });
    if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
    const raw = await req.text();
    if (raw.length > 20000) return json({ error: "Notification trop volumineuse." }, 413);
    const r = await handleWebhook(deps, provider, raw, req.headers);
    return json(r.body, r.status);
  }

  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = body.action;

  try {
    if (action === "reconcile") {
      let allowed = await isCron(req, db);
      if (!allowed) {
        const user = await currentUser(req, db);
        allowed = Boolean(user && (await isAdmin(db, user.id)));
      }
      if (!allowed) return json({ error: "Réservé à la tâche planifiée et aux administrateurs." }, 401);
      const r = await handleReconcile(deps);
      return json(r.body, r.status);
    }

    const user = await currentUser(req, db);
    if (!user) return json({ error: "Session invalide ou expirée : reconnectez-vous." }, 401);
    if (action === "checkout") {
      const r = await handleCheckout(deps, user.id, body);
      return json(r.body, r.status);
    }
    if (action === "confirm") {
      const r = await handleConfirm(deps, user.id, body);
      return json(r.body, r.status);
    }
    if (action === "health") {
      if (!(await isAdmin(db, user.id))) return json({ error: "Réservé aux administrateurs." }, 403);
      const r = await handleHealth(deps, body.provider);
      if (r.status !== 400) {
        await db.from("audit_logs").insert({
          actor_id: user.id,
          action: "payment.health",
          entity_type: "provider",
          entity_id: String(body.provider),
          details: { state: r.body.state },
        });
      }
      return json(r.body, r.status);
    }
    return json({ error: "Action inconnue : checkout, confirm, health ou reconcile." }, 400);
  } catch (e) {
    console.error("payments", action, (e as Error).message);
    return json({ error: "Erreur interne du service de paiement." }, 500);
  }
};

Deno.serve(withCors(handleRequest, parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"))));
