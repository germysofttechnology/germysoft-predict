import { SUPABASE_PUBLIC } from "./supabase.public";

/**
 * Configuration publique du frontend.
 * Rappel : aucune clé secrète (IA, API sportives) ne doit transiter ici.
 */
const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || "";
const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || "";
const isPreview = import.meta.env.MODE === "preview";

// L'aperçu statique (hébergé dans un bac à sable sans accès réseau externe) reste en démo seule.
const url = isPreview ? "" : envUrl || SUPABASE_PUBLIC.url;
const anonKey = isPreview ? "" : envKey || SUPABASE_PUBLIC.publishableKey;

export const env = {
  supabaseUrl: url,
  supabaseAnonKey: anonKey,
  isSupabaseConfigured: Boolean(url && anonKey),
  demoEnabled: (import.meta.env.VITE_ENABLE_DEMO ?? "true") !== "false",
  useHashRouter: isPreview,
  isPreview,
  appVersion: "0.10.0",
};
