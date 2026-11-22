/**
 * Types de l'orchestrateur IA GermySoft (OpenAI, Anthropic, DeepSeek).
 * Module pur : exécuté par l'Edge Function, testé par Vitest.
 */

export type AiProviderId = "openai" | "anthropic" | "deepseek";
export const AI_PROVIDERS: readonly AiProviderId[] = ["openai", "anthropic", "deepseek"];

export const SECRET_NAMES: Record<AiProviderId, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

export const PROVIDER_LABELS: Record<AiProviderId, string> = {
  openai: "OpenAI",
  anthropic: "Claude",
  deepseek: "DeepSeek",
};

export interface AiProviderSettings {
  model: string;
  /** OpenAI : none | low | medium | high. DeepSeek : « disabled » coupe le mode réflexion. */
  reasoning: string;
  maxOutputTokens: number;
  timeoutSeconds: number;
  /** Tarifs saisis par l'administrateur (USD par million de jetons) ; null = coût non calculé. */
  priceInputPerM: number | null;
  priceOutputPerM: number | null;
}

export const DEFAULT_PROVIDER_SETTINGS: Record<AiProviderId, AiProviderSettings> = {
  openai: { model: "gpt-6.1-terra", reasoning: "low", maxOutputTokens: 2500, timeoutSeconds: 60, priceInputPerM: null, priceOutputPerM: null },
  anthropic: {
    model: "claude-sonnet-5-5",
    reasoning: "none",
    maxOutputTokens: 2000,
    timeoutSeconds: 60,
    priceInputPerM: null,
    priceOutputPerM: null,
  },
  deepseek: {
    model: "deepseek-flash",
    reasoning: "disabled",
    maxOutputTokens: 2000,
    timeoutSeconds: 60,
    priceInputPerM: null,
    priceOutputPerM: null,
  },
};

const MODEL_PATTERN = /^[A-Za-z0-9._:-]{2,80}$/;
const REASONING: Record<AiProviderId, string[]> = {
  openai: ["none", "low", "medium", "high"],
  anthropic: ["none"],
  deepseek: ["disabled", "low", "high"],
};

/** Réglages lus en base, validés et complétés par les valeurs par défaut. */
export function resolveProviderSettings(provider: AiProviderId, raw: unknown): AiProviderSettings {
  const d = DEFAULT_PROVIDER_SETTINGS[provider];
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, fallback: number) => {
    const n = Number(v);
    return v != null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  const price = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));
  return {
    model: typeof s.model === "string" && MODEL_PATTERN.test(s.model) ? s.model : d.model,
    reasoning: typeof s.reasoning === "string" && REASONING[provider].includes(s.reasoning) ? s.reasoning : d.reasoning,
    maxOutputTokens: Math.round(num(s.maxOutputTokens, 500, 8000, d.maxOutputTokens)),
    timeoutSeconds: Math.round(num(s.timeoutSeconds, 10, 120, d.timeoutSeconds)),
    priceInputPerM: price(s.priceInputPerM),
    priceOutputPerM: price(s.priceOutputPerM),
  };
}

export type AiErrorKind = "auth" | "rate_limit" | "timeout" | "unavailable" | "invalid_output" | "refused" | "bad_request" | "truncated";

export class AiError extends Error {
  constructor(
    message: string,
    public kind: AiErrorKind,
    public httpStatus: number | null = null,
  ) {
    super(message);
    this.name = "AiError";
  }
}

/** Erreurs pour lesquelles une seconde tentative a une chance d'aboutir. */
export const RETRYABLE: AiErrorKind[] = ["rate_limit", "timeout", "unavailable", "invalid_output", "truncated"];

export interface Usage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface RawCompletion {
  text: string;
  usage: Usage;
  /** Modèle effectivement servi, tel que renvoyé par l'API. */
  servedModel: string | null;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{
  status: number;
  text(): Promise<string>;
}>;
