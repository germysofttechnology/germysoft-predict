import type { ProviderStatus } from "@/types/domain";

/**
 * Statut des fournisseurs IA.
 * Règle : l'état « connected » n'est JAMAIS déduit — il ne peut provenir
 * que d'un test réel exécuté côté serveur (Edge Function « ai-orchestrator », tâche health)
 * et enregistré avec son horodatage.
 */
export const AI_PROVIDERS_NOT_CONFIGURED: ProviderStatus[] = [
  {
    id: "openai",
    name: "OpenAI",
    role: "GPT Sports Analyst",
    state: "missing_config",
    model: null,
    lastCheckedAt: null,
    message: "Ajoutez OPENAI_API_KEY dans Supabase Secrets, puis lancez un test de connexion.",
  },
  {
    id: "anthropic",
    name: "Claude",
    role: "Claude Sports Analyst",
    state: "missing_config",
    model: null,
    lastCheckedAt: null,
    message: "Ajoutez ANTHROPIC_API_KEY dans Supabase Secrets, puis lancez un test de connexion.",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    role: "DeepSeek Sports Analyst",
    state: "missing_config",
    model: null,
    lastCheckedAt: null,
    message: "Ajoutez DEEPSEEK_API_KEY dans Supabase Secrets, puis lancez un test de connexion.",
  },
];

/** Garde-fou : rétrograde tout « connected » qui n'a pas d'horodatage de test. */
export function enforceHonestStatus(statuses: ProviderStatus[]): ProviderStatus[] {
  return statuses.map((s) =>
    s.state === "connected" && !s.lastCheckedAt
      ? { ...s, state: "unavailable", message: "Aucun test de connexion enregistré : statut non confirmé." }
      : s,
  );
}
