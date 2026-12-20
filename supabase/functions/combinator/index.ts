/**
 * GermySoft-Predict — Edge Function « combinator » (Phase 7)
 *
 * Tâches (champ « job ») :
 *   generate  Générateur de combinaisons (mode exhaustif ou optimisé) à partir des matrices
 *             de scores publiées par le moteur statistique et des cotes observées.
 *   simulate  Simulation Monte-Carlo d'une combinaison (10 000 à 100 000 tirages selon l'offre),
 *             avec scénario hypothétique facultatif.
 *
 * Autorisation : utilisateur connecté uniquement. Chaque calcul consomme le quota journalier
 * de son offre (combinations_per_day / simulations_per_day), après validation de la requête.
 * Aucune cote n'est inventée : une combinaison sans cote pour chaque sélection n'a ni cote de
 * combiné ni espérance. Aucun pari n'est placé.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import type { ModelSource } from "../_shared/combos/index.ts";
import { handle, type QuotaResult } from "./lib/handler.ts";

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

  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Authentification requise." }, 401);
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth.user) return json({ error: "Session invalide ou expirée." }, 401);
  const userId = auth.user.id;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Corps JSON invalide." }, 400);
  }

  try {
    const res = await handle(body, {
      inputs: async (matchIds) => {
        const { data, error } = await db.rpc("combinator_inputs", { _match_ids: matchIds });
        if (error) throw new Error(error.message);
        return (Array.isArray(data) ? data : []) as ModelSource[];
      },
      reserve: async (job, iterations) => {
        const { data, error } = await db.rpc("combinator_reserve", { _user: userId, _job: job, _iterations: iterations });
        if (error) throw new Error(error.message);
        return data as QuotaResult;
      },
    });
    return json(res.body, res.status);
  } catch (e) {
    console.error("combinator", e instanceof Error ? e.message : String(e));
    return json({ error: "Le calcul n'a pas pu aboutir. Réessayez dans un instant." }, 500);
  }
};

Deno.serve(withCors(handleRequest, parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"))));
