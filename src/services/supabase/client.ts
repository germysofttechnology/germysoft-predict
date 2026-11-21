import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/config/env";
import type { Database } from "./types";

export type TypedSupabase = SupabaseClient<Database>;

/**
 * Client Supabase public (clé publishable). Null si la configuration est absente :
 * l'interface affiche alors « Configuration requise » au lieu de simuler une connexion.
 */
export const supabase: TypedSupabase | null = env.isSupabaseConfigured
  ? createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;
