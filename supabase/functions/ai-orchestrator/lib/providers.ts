/**
 * Adaptateurs des trois fournisseurs d'IA.
 *
 *   OpenAI    : Responses API, sortie structurée stricte (text.format json_schema)
 *   Anthropic : Messages API (version 2026-10-21), output_config.format json_schema
 *   DeepSeek  : chat/completions (format OpenAI), response_format json_object
 *
 * Les clés ne quittent jamais l'Edge Function. Chaque appel a un délai
 * maximal ; les erreurs sont typées pour décider d'une nouvelle tentative.
 */
import { SCHEMA_REMINDER } from "./prompt.ts";
import { ANALYSIS_SCHEMA } from "./schema.ts";
import { AiError, type AiProviderId, type AiProviderSettings, type FetchLike, PROVIDER_LABELS, type RawCompletion } from "./types.ts";

export const ENDPOINTS = {
  openai: { completion: "https://api.openai.com/v1/responses", models: "https://api.openai.com/v1/models" },
  anthropic: { completion: "https://api.anthropic.com/v1/messages", models: "https://api.anthropic.com/v1/models?limit=1000" },
  deepseek: { completion: "https://api.deepseek.com/chat/completions", models: "https://api.deepseek.com/models" },
} as const;

export const ANTHROPIC_VERSION = "2026-10-21";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

// deno-lint-ignore no-explicit-any
type Any = any;

async function request(
  fetchFn: FetchLike,
  label: string,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
  timeoutMs: number,
) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let json: Any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  } catch (e) {
    if (ctrl.signal.aborted) throw new AiError(`${label} : délai de ${Math.round(timeoutMs / 1000)} s dépassé.`, "timeout");
    throw new AiError(`${label} : erreur réseau (${e instanceof Error ? e.message : String(e)}).`, "unavailable");
  } finally {
    clearTimeout(timer);
  }
}

export function httpError(label: string, status: number, json: Any): AiError {
  const detail = String(json?.error?.message ?? json?.message ?? json?.error ?? `HTTP ${status}`).slice(0, 300);
  if (status === 401 || status === 403) return new AiError(`${label} : clé d'API refusée (${detail}).`, "auth", status);
  if (status === 402) return new AiError(`${label} : solde ou crédit insuffisant (${detail}).`, "auth", status);
  if (status === 429) return new AiError(`${label} : limite de débit atteinte (${detail}).`, "rate_limit", status);
  if (status === 404) return new AiError(`${label} : ressource ou modèle introuvable (${detail}).`, "bad_request", status);
  if (status >= 500) return new AiError(`${label} : service indisponible (HTTP ${status}).`, "unavailable", status);
  return new AiError(`${label} : requête refusée (${detail}).`, "bad_request", status);
}

const usesReasoning = (model: string) => /^(gpt-5|gpt-6|o\d)/.test(model);

// ─── OpenAI ─────────────────────────────────────────────────────────

export function openAiBody(settings: AiProviderSettings, system: string, messages: ChatMessage[]) {
  return {
    model: settings.model,
    instructions: system,
    input: messages.map((m) => ({ role: m.role, content: m.content })),
    text: { format: { type: "json_schema", name: "analyse_match", strict: true, schema: ANALYSIS_SCHEMA } },
    max_output_tokens: settings.maxOutputTokens,
    store: false,
    ...(usesReasoning(settings.model) ? { reasoning: { effort: settings.reasoning } } : {}),
  };
}

export function parseOpenAi(json: Any): RawCompletion {
  const label = PROVIDER_LABELS.openai;
  if (json?.status === "incomplete") {
    throw new AiError(`${label} : réponse incomplète (${json?.incomplete_details?.reason ?? "raison inconnue"}).`, "truncated");
  }
  if (json?.status === "failed") throw new AiError(`${label} : génération échouée (${json?.error?.message ?? "erreur inconnue"}).`, "unavailable");
  const parts: Any[] = (json?.output ?? []).filter((o: Any) => o?.type === "message").flatMap((o: Any) => o?.content ?? []);
  const refusal = parts.find((c) => c?.type === "refusal");
  if (refusal) throw new AiError(`${label} : demande refusée par le modèle (${String(refusal.refusal ?? "").slice(0, 200)}).`, "refused");
  const text = parts
    .filter((c) => c?.type === "output_text")
    .map((c) => c.text)
    .join("");
  if (!text.trim()) throw new AiError(`${label} : réponse vide.`, "invalid_output");
  return {
    text,
    usage: { inputTokens: json?.usage?.input_tokens ?? null, outputTokens: json?.usage?.output_tokens ?? null },
    servedModel: json?.model ?? null,
  };
}

// ─── Anthropic ──────────────────────────────────────────────────────

export function anthropicBody(settings: AiProviderSettings, system: string, messages: ChatMessage[]) {
  return {
    model: settings.model,
    max_tokens: settings.maxOutputTokens,
    system,
    messages,
    output_config: { format: { type: "json_schema", schema: ANALYSIS_SCHEMA } },
  };
}

export function parseAnthropic(json: Any): RawCompletion {
  const label = PROVIDER_LABELS.anthropic;
  if (json?.stop_reason === "refusal") throw new AiError(`${label} : demande refusée par le modèle.`, "refused");
  if (json?.stop_reason === "max_tokens") throw new AiError(`${label} : réponse tronquée (limite de jetons atteinte).`, "truncated");
  const text = (json?.content ?? [])
    .filter((b: Any) => b?.type === "text")
    .map((b: Any) => b.text)
    .join("");
  if (!text.trim()) throw new AiError(`${label} : réponse vide.`, "invalid_output");
  return {
    text,
    usage: { inputTokens: json?.usage?.input_tokens ?? null, outputTokens: json?.usage?.output_tokens ?? null },
    servedModel: json?.model ?? null,
  };
}

// ─── DeepSeek ───────────────────────────────────────────────────────

export function deepSeekBody(settings: AiProviderSettings, system: string, messages: ChatMessage[]) {
  const thinking = settings.reasoning !== "disabled";
  return {
    model: settings.model,
    messages: [{ role: "system", content: `${system}\n\n${SCHEMA_REMINDER}` }, ...messages],
    response_format: { type: "json_object" },
    max_tokens: settings.maxOutputTokens,
    thinking: { type: thinking ? "enabled" : "disabled" },
    ...(thinking ? { reasoning_effort: settings.reasoning } : {}),
    stream: false,
  };
}

export function parseDeepSeek(json: Any): RawCompletion {
  const label = PROVIDER_LABELS.deepseek;
  const choice = json?.choices?.[0];
  if (choice?.finish_reason === "length") throw new AiError(`${label} : réponse tronquée (limite de jetons atteinte).`, "truncated");
  if (choice?.finish_reason === "content_filter") throw new AiError(`${label} : réponse filtrée par le fournisseur.`, "refused");
  const text = String(choice?.message?.content ?? "");
  // DeepSeek remplace une sortie non JSON par des espaces : on la traite comme invalide
  if (!text.trim()) throw new AiError(`${label} : réponse vide.`, "invalid_output");
  return {
    text,
    usage: { inputTokens: json?.usage?.prompt_tokens ?? null, outputTokens: json?.usage?.completion_tokens ?? null },
    servedModel: json?.model ?? null,
  };
}

// ─── Appel générique ────────────────────────────────────────────────

export async function complete(
  provider: AiProviderId,
  key: string,
  settings: AiProviderSettings,
  system: string,
  messages: ChatMessage[],
  fetchFn: FetchLike,
  timeoutMs = settings.timeoutSeconds * 1000,
): Promise<RawCompletion> {
  const label = PROVIDER_LABELS[provider];
  let headers: Record<string, string>;
  let body: unknown;
  if (provider === "openai") {
    headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    body = openAiBody(settings, system, messages);
  } else if (provider === "anthropic") {
    headers = { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION, "Content-Type": "application/json" };
    body = anthropicBody(settings, system, messages);
  } else {
    headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    body = deepSeekBody(settings, system, messages);
  }
  const res = await request(fetchFn, label, ENDPOINTS[provider].completion, { method: "POST", headers, body: JSON.stringify(body) }, timeoutMs);
  if (res.status < 200 || res.status >= 300) throw httpError(label, res.status, res.json);
  if (!res.json) throw new AiError(`${label} : réponse illisible.`, "unavailable", res.status);
  return provider === "openai" ? parseOpenAi(res.json) : provider === "anthropic" ? parseAnthropic(res.json) : parseDeepSeek(res.json);
}

/**
 * Test de connexion réel et gratuit : liste des modèles accessibles avec la clé,
 * puis vérification que le modèle configuré en fait partie.
 */
export async function healthCheck(provider: AiProviderId, key: string, model: string, fetchFn: FetchLike, timeoutMs = 15_000) {
  const label = PROVIDER_LABELS[provider];
  const headers: Record<string, string> =
    provider === "anthropic" ? { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION } : { Authorization: `Bearer ${key}` };
  const res = await request(fetchFn, label, ENDPOINTS[provider].models, { method: "GET", headers }, timeoutMs);
  if (res.status < 200 || res.status >= 300) throw httpError(label, res.status, res.json);
  const ids: string[] = Array.isArray(res.json?.data) ? res.json.data.map((m: Any) => String(m?.id ?? "")).filter(Boolean) : [];
  if (!ids.length) throw new AiError(`${label} : liste des modèles vide ou illisible.`, "unavailable", res.status);
  const available = ids.includes(model);
  return { modelsCount: ids.length, modelAvailable: available, models: ids.slice(0, 200) };
}
