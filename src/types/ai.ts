import type { OneXTwo } from "./domain";

/** Agents IA du GermySoft AI Orchestrator (Phase 5). */
export type AiProvider = "openai" | "anthropic" | "deepseek";

export const AI_PROVIDER_ORDER: AiProvider[] = ["openai", "anthropic", "deepseek"];

export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  openai: "OpenAI",
  anthropic: "Claude",
  deepseek: "DeepSeek",
};

export type AiConfidence = "low" | "medium" | "high";

export const CONFIDENCE_LABELS: Record<AiConfidence, string> = {
  low: "Confiance faible",
  medium: "Confiance moyenne",
  high: "Confiance élevée",
};

/** Analyse validée côté serveur (schéma JSON strict + contrôles métier). */
export interface AiAnalysisContent {
  probabilities: OneXTwo;
  over25: number | null;
  bttsYes: number | null;
  confidence: AiConfidence;
  keyFactors: string[];
  risks: string[];
  dataUsed: string[];
  missingData: string[];
  summary: string;
}

export interface AiProviderResult {
  provider: AiProvider;
  model: string;
  status: "success" | "error";
  analysis: AiAnalysisContent | null;
  /** Message destiné à l'utilisateur (le détail technique reste réservé aux administrateurs) */
  error: string | null;
  createdAt: string;
  latencyMs: number | null;
  promptVersion: string;
  warnings: string[];
}

export interface ProviderAnalysisSlot {
  /** Dernière analyse réussie */
  success: AiProviderResult | null;
  /** Échec plus récent que la dernière réussite (ou unique tentative) */
  lastError: AiProviderResult | null;
}

export interface MatchAiAnalyses {
  matchId: string;
  providers: Record<AiProvider, ProviderAnalysisSlot>;
  lastRunAt: string | null;
  /** Données de démonstration : aucune IA n'a été appelée */
  fictional: boolean;
}

export interface AiRequestResult {
  status: "done" | "partial" | "failed" | "cached";
  providers: { provider: AiProvider; status: "success" | "error"; error: string | null }[];
  quotaRefunded: boolean;
  quota: { used: number; limit: number; remaining: number } | null;
}
