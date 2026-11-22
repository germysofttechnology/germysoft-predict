import { describe, expect, it } from "vitest";
import { computeCost, runAll, runProvider, totalUsage } from "./orchestrate.ts";
import { buildUserPrompt, SYSTEM_PROMPT } from "./prompt.ts";
import { ANTHROPIC_VERSION, anthropicBody, complete, deepSeekBody, healthCheck, httpError, openAiBody } from "./providers.ts";
import { extractJson, validateAnalysis } from "./schema.ts";
import { DEFAULT_PROVIDER_SETTINGS, type FetchLike, resolveProviderSettings } from "./types.ts";

const GOOD = {
  probabilities: { home: 0.46, draw: 0.28, away: 0.26 },
  over_2_5: 0.51,
  btts_yes: 0.48,
  confidence: "medium",
  key_factors: ["Moteur statistique : 45 % domicile.", "Cote moyenne du marché proche du moteur."],
  risks: ["Compositions inconnues."],
  data_used: ["engine", "standings", "odds"],
  missing_data: ["Blessures et suspensions"],
  summary: "Léger avantage à l'équipe à domicile, cohérent avec le moteur et le marché, mais l'incertitude reste importante.",
};

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

/** Faux fetch : renvoie les réponses dans l'ordre et enregistre les requêtes. */
function fakeFetch(responses: Array<{ status: number; body: unknown } | "timeout" | "network">) {
  const calls: Call[] = [];
  let i = 0;
  const fn: FetchLike = (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const r = responses[Math.min(i++, responses.length - 1)];
    if (r === "network") return Promise.reject(new Error("ECONNRESET"));
    if (r === "timeout") {
      return new Promise((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    return Promise.resolve({ status: r.status, text: () => Promise.resolve(typeof r.body === "string" ? r.body : JSON.stringify(r.body)) });
  };
  return { fn, calls };
}

const openAiOk = (payload: unknown = GOOD) => ({
  status: 200,
  body: {
    status: "completed",
    model: "gpt-6.1-terra-2026-10-01",
    output: [
      { type: "reasoning", summary: [] },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify(payload) }] },
    ],
    usage: { input_tokens: 1200, output_tokens: 300 },
  },
});
const anthropicOk = (payload: unknown = GOOD) => ({
  status: 200,
  body: {
    model: "claude-sonnet-5-5",
    stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify(payload) }],
    usage: { input_tokens: 1100, output_tokens: 280 },
  },
});
const deepSeekOk = (content: string = JSON.stringify(GOOD)) => ({
  status: 200,
  body: {
    model: "deepseek-flash",
    choices: [{ finish_reason: "stop", message: { content } }],
    usage: { prompt_tokens: 1000, completion_tokens: 250 },
  },
});

const job = (provider: "openai" | "anthropic" | "deepseek", settings = {}) => ({
  provider,
  key: "sk-test",
  settings: { ...DEFAULT_PROVIDER_SETTINGS[provider], ...settings },
});
const noSleep = { sleep: () => Promise.resolve() };

describe("validation des analyses", () => {
  it("accepte une réponse conforme", () => {
    const r = validateAnalysis(GOOD);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.probabilities.home + r.value.probabilities.draw + r.value.probabilities.away).toBeCloseTo(1, 10);
      expect(r.value.over25).toBe(0.51);
      expect(r.value.keyFactors).toHaveLength(2);
    }
  });

  it("renormalise une somme légèrement différente de 1 et convertit les pourcentages", () => {
    const r = validateAnalysis({ ...GOOD, probabilities: { home: 47, draw: 28, away: 27 } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.probabilities.home).toBeCloseTo(0.47 / 1.02, 6);
      expect(r.warnings[0]).toMatch(/renormalisées/);
    }
  });

  it("refuse les sommes aberrantes, l'excès de certitude et les champs manquants", () => {
    expect(validateAnalysis({ ...GOOD, probabilities: { home: 0.6, draw: 0.3, away: 0.3 } }).ok).toBe(false);
    expect(validateAnalysis({ ...GOOD, probabilities: { home: 0.97, draw: 0.02, away: 0.01 } }).ok).toBe(false);
    expect(validateAnalysis({ ...GOOD, probabilities: { home: 0.5, draw: 0.5 } }).ok).toBe(false);
    expect(validateAnalysis({ ...GOOD, confidence: "certain" }).ok).toBe(false);
    expect(validateAnalysis({ ...GOOD, key_factors: [] }).ok).toBe(false);
    expect(validateAnalysis({ ...GOOD, summary: "Court." }).ok).toBe(false);
    expect(validateAnalysis({ ...GOOD, over_2_5: 1.7 }).ok).toBe(true); // 1,7 % converti
    expect(validateAnalysis({ ...GOOD, over_2_5: 170 }).ok).toBe(false);
    expect(validateAnalysis({ ...GOOD, over_2_5: null, btts_yes: null }).ok).toBe(true);
    expect(validateAnalysis(null).ok).toBe(false);
  });

  it("refuse les formulations de certitude mais pas les mises en garde", () => {
    const bad = validateAnalysis({ ...GOOD, summary: "C'est un pari sûr : victoire assurée pour l'équipe à domicile ce week-end." });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/certitude/);
    expect(validateAnalysis({ ...GOOD, risks: ["Gain garanti à 100 %"] }).ok).toBe(false);
    expect(
      validateAnalysis({ ...GOOD, summary: "Aucun résultat n'est certain ; l'estimation reste incertaine et doit être prise avec prudence." }).ok,
    ).toBe(true);
  });

  it("extrait le JSON entouré de texte ou d'un bloc de code", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Voici : {"a":{"b":2}} fin')).toEqual({ a: { b: 2 } });
    expect(() => extractJson("   ")).toThrow();
    expect(() => extractJson("pas de json")).toThrow();
  });
});

describe("réglages des fournisseurs", () => {
  it("borne les valeurs et rejette les modèles invalides", () => {
    const s = resolveProviderSettings("openai", {
      model: "rm -rf /",
      maxOutputTokens: 99999,
      timeoutSeconds: 1,
      reasoning: "max",
      priceInputPerM: -3,
      priceOutputPerM: "5",
    });
    expect(s.model).toBe(DEFAULT_PROVIDER_SETTINGS.openai.model);
    expect(s.maxOutputTokens).toBe(8000);
    expect(s.timeoutSeconds).toBe(10);
    expect(s.reasoning).toBe("low");
    expect(s.priceInputPerM).toBeNull();
    expect(s.priceOutputPerM).toBe(5);
    expect(resolveProviderSettings("deepseek", { reasoning: "high", model: "deepseek-v4-pro" })).toMatchObject({
      reasoning: "high",
      model: "deepseek-v4-pro",
    });
    expect(resolveProviderSettings("anthropic", null)).toEqual(DEFAULT_PROVIDER_SETTINGS.anthropic);
  });
});

describe("requêtes envoyées aux fournisseurs", () => {
  const msgs = [{ role: "user" as const, content: buildUserPrompt({ match: "A-B" }) }];

  it("OpenAI : Responses API, schéma strict, aucune conservation", () => {
    const b = openAiBody(DEFAULT_PROVIDER_SETTINGS.openai, SYSTEM_PROMPT, msgs) as Record<string, any>;
    expect(b.text.format).toMatchObject({ type: "json_schema", strict: true });
    expect(b.text.format.schema.additionalProperties).toBe(false);
    expect(b.store).toBe(false);
    expect(b.reasoning).toEqual({ effort: "low" });
    expect(b.max_output_tokens).toBe(2500);
    expect(openAiBody({ ...DEFAULT_PROVIDER_SETTINGS.openai, model: "gpt-4.1" }, SYSTEM_PROMPT, msgs)).not.toHaveProperty("reasoning");
  });

  it("Anthropic : output_config json_schema, sans température", () => {
    const b = anthropicBody(DEFAULT_PROVIDER_SETTINGS.anthropic, SYSTEM_PROMPT, msgs) as Record<string, any>;
    expect(b.output_config.format.type).toBe("json_schema");
    expect(b).not.toHaveProperty("temperature");
    expect(b.system).toBe(SYSTEM_PROMPT);
    expect(b.max_tokens).toBe(2000);
  });

  it("DeepSeek : mode json, mot « json » présent, réflexion désactivée par défaut", () => {
    const b = deepSeekBody(DEFAULT_PROVIDER_SETTINGS.deepseek, SYSTEM_PROMPT, msgs) as Record<string, any>;
    expect(b.response_format).toEqual({ type: "json_object" });
    expect(b.thinking).toEqual({ type: "disabled" });
    expect(b).not.toHaveProperty("reasoning_effort");
    expect(JSON.stringify(b.messages).toLowerCase()).toContain("json");
    expect(b.messages[0].role).toBe("system");
    const t = deepSeekBody({ ...DEFAULT_PROVIDER_SETTINGS.deepseek, reasoning: "high" }, SYSTEM_PROMPT, msgs) as Record<string, any>;
    expect(t.thinking).toEqual({ type: "enabled" });
    expect(t.reasoning_effort).toBe("high");
  });

  it("transmet les bons en-têtes d'authentification", async () => {
    const a = fakeFetch([anthropicOk()]);
    await complete("anthropic", "sk-ant", DEFAULT_PROVIDER_SETTINGS.anthropic, SYSTEM_PROMPT, msgs, a.fn);
    expect(a.calls[0].headers["x-api-key"]).toBe("sk-ant");
    expect(a.calls[0].headers["anthropic-version"]).toBe(ANTHROPIC_VERSION);
    expect(a.calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    const o = fakeFetch([openAiOk()]);
    await complete("openai", "sk-oa", DEFAULT_PROVIDER_SETTINGS.openai, SYSTEM_PROMPT, msgs, o.fn);
    expect(o.calls[0].headers.Authorization).toBe("Bearer sk-oa");
    expect(o.calls[0].url).toBe("https://api.openai.com/v1/responses");
  });
});

describe("analyse des réponses et erreurs", () => {
  const msgs = [{ role: "user" as const, content: "json" }];
  const run = (provider: "openai" | "anthropic" | "deepseek", body: unknown, status = 200) =>
    complete(provider, "k", DEFAULT_PROVIDER_SETTINGS[provider], SYSTEM_PROMPT, msgs, fakeFetch([{ status, body }]).fn);

  it("lit le texte et l'usage des trois formats", async () => {
    expect((await run("openai", openAiOk().body)).usage).toEqual({ inputTokens: 1200, outputTokens: 300 });
    expect((await run("anthropic", anthropicOk().body)).usage).toEqual({ inputTokens: 1100, outputTokens: 280 });
    const d = await run("deepseek", deepSeekOk().body);
    expect(d.usage).toEqual({ inputTokens: 1000, outputTokens: 250 });
    expect(JSON.parse(d.text)).toEqual(GOOD);
  });

  it("type les refus, troncatures et réponses vides", async () => {
    await expect(
      run("openai", { status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "non" }] }] }),
    ).rejects.toMatchObject({ kind: "refused" });
    await expect(run("openai", { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] })).rejects.toMatchObject({
      kind: "truncated",
    });
    await expect(run("anthropic", { stop_reason: "refusal", content: [] })).rejects.toMatchObject({ kind: "refused" });
    await expect(run("anthropic", { stop_reason: "max_tokens", content: [{ type: "text", text: "{" }] })).rejects.toMatchObject({
      kind: "truncated",
    });
    await expect(run("deepseek", deepSeekOk("   \n ").body)).rejects.toMatchObject({ kind: "invalid_output" });
    await expect(run("deepseek", { choices: [{ finish_reason: "length", message: { content: "{" } }] })).rejects.toMatchObject({ kind: "truncated" });
  });

  it("classe les statuts HTTP", async () => {
    await expect(run("openai", { error: { message: "Incorrect API key" } }, 401)).rejects.toMatchObject({ kind: "auth", httpStatus: 401 });
    await expect(run("deepseek", { error: { message: "Insufficient Balance" } }, 402)).rejects.toMatchObject({ kind: "auth" });
    await expect(run("anthropic", { error: { message: "rate" } }, 429)).rejects.toMatchObject({ kind: "rate_limit" });
    await expect(run("anthropic", "<html>", 529)).rejects.toMatchObject({ kind: "unavailable" });
    await expect(run("openai", { error: { message: "bad schema" } }, 400)).rejects.toMatchObject({ kind: "bad_request" });
    expect(httpError("X", 404, null).message).toMatch(/introuvable/);
  });

  it("détecte les délais dépassés et les erreurs réseau", async () => {
    const t = fakeFetch(["timeout"]);
    await expect(complete("openai", "k", DEFAULT_PROVIDER_SETTINGS.openai, SYSTEM_PROMPT, msgs, t.fn, 20)).rejects.toMatchObject({ kind: "timeout" });
    const n = fakeFetch(["network"]);
    await expect(complete("openai", "k", DEFAULT_PROVIDER_SETTINGS.openai, SYSTEM_PROMPT, msgs, n.fn)).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("test de connexion", () => {
  it("liste les modèles et vérifie le modèle configuré", async () => {
    const f = fakeFetch([{ status: 200, body: { data: [{ id: "deepseek-flash" }, { id: "deepseek-v4-pro" }] } }]);
    const r = await healthCheck("deepseek", "k", "deepseek-flash", f.fn);
    expect(r).toMatchObject({ modelsCount: 2, modelAvailable: true });
    expect(f.calls[0]).toMatchObject({ method: "GET", url: "https://api.deepseek.com/models" });
    const g = fakeFetch([{ status: 200, body: { data: [{ id: "claude-haiku-5-5" }] } }]);
    expect((await healthCheck("anthropic", "k", "claude-sonnet-5-5", g.fn)).modelAvailable).toBe(false);
    expect(g.calls[0].headers["anthropic-version"]).toBe(ANTHROPIC_VERSION);
  });

  it("échoue avec une clé refusée ou une liste vide", async () => {
    await expect(healthCheck("openai", "k", "m", fakeFetch([{ status: 401, body: { error: { message: "invalid" } } }]).fn)).rejects.toMatchObject({
      kind: "auth",
    });
    await expect(healthCheck("openai", "k", "m", fakeFetch([{ status: 200, body: { data: [] } }]).fn)).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("orchestration", () => {
  it("réussit du premier coup et calcule le coût seulement avec des tarifs saisis", async () => {
    const out = await runProvider(job("openai"), { m: 1 }, fakeFetch([openAiOk()]).fn, noSleep);
    expect(out.status).toBe("success");
    expect(out.attempts).toHaveLength(1);
    expect(out.attempts[0].costUsd).toBeNull();
    const priced = await runProvider(job("openai", { priceInputPerM: 1, priceOutputPerM: 5 }), { m: 1 }, fakeFetch([openAiOk()]).fn, noSleep);
    expect(priced.attempts[0].costUsd).toBeCloseTo((1200 * 1 + 300 * 5) / 1e6, 9);
    expect(totalUsage(priced)).toMatchObject({ inputTokens: 1200, outputTokens: 300 });
  });

  it("renvoie l'erreur de validation au modèle lors de la seconde tentative", async () => {
    const f = fakeFetch([anthropicOk({ ...GOOD, summary: "Pari sûr, victoire assurée à domicile sans discussion possible." }), anthropicOk()]);
    const out = await runProvider(job("anthropic"), { m: 1 }, f.fn, noSleep);
    expect(out.status).toBe("success");
    expect(out.attempts.map((a) => a.status)).toEqual(["error", "success"]);
    const second = f.calls[1].body as { messages: Array<{ role: string; content: string }> };
    expect(second.messages).toHaveLength(3);
    expect(second.messages[1].role).toBe("assistant");
    expect(second.messages[2].content).toMatch(/certitude/);
    // la tentative refusée a consommé des jetons : ils sont comptés
    expect(totalUsage(out).inputTokens).toBe(2200);
  });

  it("réessaie une réponse DeepSeek vide puis abandonne proprement", async () => {
    const f = fakeFetch([deepSeekOk(" "), deepSeekOk(" ")]);
    const out = await runProvider(job("deepseek"), { m: 1 }, f.fn, noSleep);
    expect(out.status).toBe("error");
    expect(out.errorKind).toBe("invalid_output");
    expect(f.calls).toHaveLength(2);
  });

  it("augmente la limite de jetons après une troncature", async () => {
    const f = fakeFetch([{ status: 200, body: { stop_reason: "max_tokens", content: [{ type: "text", text: "{" }] } }, anthropicOk()]);
    const out = await runProvider(job("anthropic"), {}, f.fn, noSleep);
    expect(out.status).toBe("success");
    expect((f.calls[1].body as { max_tokens: number }).max_tokens).toBe(3200);
  });

  it("ne réessaie pas une clé refusée ni une requête invalide", async () => {
    const f = fakeFetch([{ status: 401, body: { error: { message: "bad key" } } }, openAiOk()]);
    const out = await runProvider(job("openai"), {}, f.fn, noSleep);
    expect(out).toMatchObject({ status: "error", errorKind: "auth" });
    expect(f.calls).toHaveLength(1);
  });

  it("marque une pause puis réessaie après une limite de débit", async () => {
    const pauses: number[] = [];
    const f = fakeFetch([{ status: 429, body: {} }, openAiOk()]);
    const out = await runProvider(job("openai"), {}, f.fn, { sleep: (ms) => (pauses.push(ms), Promise.resolve()) });
    expect(out.status).toBe("success");
    expect(pauses).toEqual([2000]);
  });

  it("ne lance pas de seconde tentative si le budget est épuisé", async () => {
    let clock = 0;
    const f = fakeFetch([{ status: 503, body: {} }, openAiOk()]);
    const fn: FetchLike = async (url, init) => {
      clock += 130_000;
      return f.fn(url, init);
    };
    const out = await runProvider(job("openai"), {}, fn, { now: () => clock, budgetMs: 135_000, ...noSleep });
    expect(out.status).toBe("error");
    expect(f.calls).toHaveLength(1);
  });

  it("tolère la panne d'un fournisseur sans bloquer les autres", async () => {
    const byUrl: FetchLike = (url, init) => {
      if (url.includes("openai")) return fakeFetch([openAiOk()]).fn(url, init);
      if (url.includes("anthropic")) return fakeFetch([{ status: 401, body: { error: { message: "invalid x-api-key" } } }]).fn(url, init);
      return Promise.reject(new Error("boom"));
    };
    const outs = await runAll([job("openai"), job("anthropic"), job("deepseek")], { m: 1 }, byUrl, noSleep);
    expect(outs.map((o) => [o.provider, o.status])).toEqual([
      ["openai", "success"],
      ["anthropic", "error"],
      ["deepseek", "error"],
    ]);
    expect(outs[2].attempts).toHaveLength(2);
  });

  it("coût nul si l'usage n'est pas fourni", () => {
    expect(
      computeCost({ inputTokens: null, outputTokens: 10 }, { ...DEFAULT_PROVIDER_SETTINGS.openai, priceInputPerM: 1, priceOutputPerM: 1 }),
    ).toBeNull();
  });
});
