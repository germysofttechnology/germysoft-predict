/**
 * Schéma de sortie commun aux trois IA et validation métier.
 *
 * Le schéma JSON est compatible avec les sorties structurées strictes
 * d'OpenAI et d'Anthropic : tous les champs requis, aucun champ
 * supplémentaire, pas de bornes numériques (non prises en charge partout).
 * Les bornes sont donc vérifiées ici, après réception.
 */

export const ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["probabilities", "over_2_5", "btts_yes", "confidence", "key_factors", "risks", "data_used", "missing_data", "summary"],
  properties: {
    probabilities: {
      type: "object",
      additionalProperties: false,
      required: ["home", "draw", "away"],
      description: "Probabilités 1X2 entre 0 et 1, de somme 1, aucune au-dessus de 0,95.",
      properties: {
        home: { type: "number", description: "Victoire de l'équipe à domicile (0 à 1)." },
        draw: { type: "number", description: "Match nul (0 à 1)." },
        away: { type: "number", description: "Victoire de l'équipe à l'extérieur (0 à 1)." },
      },
    },
    over_2_5: { anyOf: [{ type: "number" }, { type: "null" }], description: "Probabilité de plus de 2,5 buts (0 à 1), ou null si non estimée." },
    btts_yes: { anyOf: [{ type: "number" }, { type: "null" }], description: "Probabilité que les deux équipes marquent (0 à 1), ou null." },
    confidence: { type: "string", enum: ["low", "medium", "high"], description: "Confiance dans l'estimation, compte tenu des données disponibles." },
    key_factors: { type: "array", items: { type: "string" }, description: "Trois à cinq facteurs tirés du contexte fourni." },
    risks: { type: "array", items: { type: "string" }, description: "Éléments qui pourraient invalider l'estimation." },
    data_used: { type: "array", items: { type: "string" }, description: "Rubriques du contexte effectivement utilisées." },
    missing_data: { type: "array", items: { type: "string" }, description: "Informations utiles absentes du contexte." },
    summary: { type: "string", description: "Synthèse en français, 2 à 5 phrases, sans formulation de certitude." },
  },
} as const;

export type Confidence = "low" | "medium" | "high";

export interface AiAnalysis {
  probabilities: { home: number; draw: number; away: number };
  over25: number | null;
  bttsYes: number | null;
  confidence: Confidence;
  keyFactors: string[];
  risks: string[];
  dataUsed: string[];
  missingData: string[];
  summary: string;
}

export type ValidationResult = { ok: true; value: AiAnalysis; warnings: string[] } | { ok: false; error: string };

/** Formulations de certitude interdites (jamais de pari présenté comme sûr). */
const CERTAINTY =
  /(pari s[ûu]r|sans aucun risque|victoire assur[ée]e|gains? assur[ée]s?|gains? garantis?|r[ée]sultat garanti|s[ûu]r à 100|garanti à 100|certain de gagner|mise s[ûu]re)/i;

const MAX_ITEMS = 6;
const MAX_ITEM_LENGTH = 240;
const MAX_SUMMARY = 1200;

function strings(v: unknown, field: string): string[] | string {
  if (!Array.isArray(v)) return `« ${field} » doit être une liste.`;
  return v
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, MAX_ITEMS)
    .map((x) => (x.length > MAX_ITEM_LENGTH ? `${x.slice(0, MAX_ITEM_LENGTH - 1)}…` : x));
}

function probability(v: unknown): number | null | undefined {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  // Certaines réponses expriment les probabilités en pourcentage
  const p = v > 1 && v <= 100 ? v / 100 : v;
  return p >= 0 && p <= 1 ? p : undefined;
}

/** Extrait l'objet JSON d'un texte (tolère un bloc ```json … ``` autour). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Réponse vide.");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error("Réponse non JSON.");
  }
}

export function validateAnalysis(raw: unknown): ValidationResult {
  if (!raw || typeof raw !== "object") return { ok: false, error: "La réponse n'est pas un objet JSON." };
  const r = raw as Record<string, unknown>;
  const warnings: string[] = [];
  const p = (r.probabilities ?? {}) as Record<string, unknown>;
  const home = probability(p.home);
  const draw = probability(p.draw);
  const away = probability(p.away);
  if (home == null || draw == null || away == null) return { ok: false, error: "Probabilités 1X2 absentes ou hors de l'intervalle 0–1." };
  const sum = home + draw + away;
  if (sum < 0.9 || sum > 1.1) return { ok: false, error: `Les probabilités 1X2 somment à ${sum.toFixed(2)} au lieu de 1.` };
  const norm = { home: home / sum, draw: draw / sum, away: away / sum };
  if (Math.max(norm.home, norm.draw, norm.away) > 0.95) return { ok: false, error: "Probabilité supérieure à 95 % : excès de certitude refusé." };
  if (Math.abs(sum - 1) > 0.005) warnings.push(`Probabilités renormalisées (somme initiale ${sum.toFixed(3)}).`);

  const over25 = probability(r.over_2_5);
  const bttsYes = probability(r.btts_yes);
  if (over25 === undefined || bttsYes === undefined)
    return { ok: false, error: "Probabilité « plus de 2,5 buts » ou « les deux marquent » invalide." };

  const confidence = r.confidence;
  if (confidence !== "low" && confidence !== "medium" && confidence !== "high") return { ok: false, error: "Niveau de confiance invalide." };

  const lists: Record<string, string[]> = {};
  for (const field of ["key_factors", "risks", "data_used", "missing_data"]) {
    const v = strings(r[field], field);
    if (typeof v === "string") return { ok: false, error: v };
    lists[field] = v;
  }
  if (!lists.key_factors.length) return { ok: false, error: "Aucun facteur clé fourni." };

  const summaryRaw = typeof r.summary === "string" ? r.summary.replace(/\s+/g, " ").trim() : "";
  if (summaryRaw.length < 20) return { ok: false, error: "Synthèse absente ou trop courte." };
  const summary = summaryRaw.length > MAX_SUMMARY ? `${summaryRaw.slice(0, MAX_SUMMARY - 1)}…` : summaryRaw;

  const allText = [summary, ...lists.key_factors, ...lists.risks].join(" ");
  if (CERTAINTY.test(allText)) return { ok: false, error: "Formulation de certitude interdite (« pari sûr », « gain garanti »…)." };

  return {
    ok: true,
    value: {
      probabilities: norm,
      over25,
      bttsYes,
      confidence,
      keyFactors: lists.key_factors,
      risks: lists.risks,
      dataUsed: lists.data_used,
      missingData: lists.missing_data,
      summary,
    },
    warnings,
  };
}
