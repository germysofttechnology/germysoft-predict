/**
 * GermySoft-Predict — Edge Function « account » (Phase 10)
 *
 * Action « delete » : suppression définitive du compte de l'utilisateur connecté.
 *   • Confirmation explicite exigée (champ confirm = "SUPPRIMER").
 *   • Refusée pendant une auto-exclusion, pour un administrateur ou si un paiement est en cours.
 *   • Les reçus et commandes payées sont conservés pour la comptabilité, détachés du compte.
 * La clé de service reste dans l'environnement de la fonction ; elle n'est jamais exposée au navigateur.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { bearerToken, validateDeleteRequest } from "./lib/request.ts";

import { parseAllowedOrigins, withCors } from "../_shared/http/cors.ts";

const CORS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const handleRequest = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Configuration Supabase incomplète." }, 500);
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const token = bearerToken(req.headers.get("Authorization"));
  if (!token) return json({ error: "Authentification requise." }, 401);
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth.user) return json({ error: "Session invalide ou expirée : reconnectez-vous." }, 401);

  const body: unknown = await req.json().catch(() => ({}));
  const verdict = validateDeleteRequest(body);
  if (!verdict.ok) return json({ error: verdict.error }, verdict.status);

  const userId = auth.user.id;
  const { data: check, error: checkError } = await db.rpc("account_deletion_check", { _user: userId });
  if (checkError) return json({ error: "Vérification impossible pour le moment." }, 500);
  if ((check as { ok?: boolean })?.ok !== true)
    return json({ error: (check as { message?: string })?.message ?? "Suppression impossible.", reason: "refused" }, 409);

  const { error: delError } = await db.auth.admin.deleteUser(userId);
  if (delError) {
    console.error("account.delete", delError.message);
    return json({ error: "La suppression a échoué. Réessayez plus tard ou contactez le support." }, 500);
  }
  await db.rpc("account_record_deletion", { _user: userId });
  return json({ ok: true, message: "Compte supprimé." });
};

Deno.serve(withCors(handleRequest, parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"))));
