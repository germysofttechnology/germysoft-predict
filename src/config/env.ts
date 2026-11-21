/**
 * Configuration publique du frontend.
 * Rappel : aucune clé secrète (IA, API sportives) ne doit transiter ici.
 */
const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || "";
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || "";

export const env = {
  supabaseUrl: url,
  supabaseAnonKey: anonKey,
  isSupabaseConfigured: Boolean(url && anonKey),
  demoEnabled: (import.meta.env.VITE_ENABLE_DEMO ?? "true") !== "false",
  useHashRouter: import.meta.env.MODE === "preview",
  appVersion: "0.1.0",
};
