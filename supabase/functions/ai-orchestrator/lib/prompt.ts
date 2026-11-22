/**
 * Consignes envoyées aux trois IA et mise en forme du contexte du match.
 * Le contexte ne contient que des données présentes en base : ce qui manque
 * est listé explicitement pour que le modèle ne le comble pas.
 */
import { ANALYSIS_SCHEMA } from "./schema.ts";

export const PROMPT_VERSION = "gs-ai-prompt-5.0";

export const SYSTEM_PROMPT = `Tu es un analyste sportif quantitatif pour GermySoft-Predict. Tu estimes des probabilités ; tu ne promets jamais de gain.

Règles impératives :
1. Utilise uniquement les données du contexte JSON fourni par l'utilisateur. Aucune autre source, aucune connaissance supposée de l'actualité.
2. N'invente aucune statistique, blessure, suspension, composition, transfert ni déclaration. Ce qui n'est pas dans le contexte est inconnu : liste-le dans "missing_data".
3. Probabilités entre 0 et 1, "home" + "draw" + "away" = 1, aucune au-dessus de 0,95. Le football reste incertain.
4. Les probabilités du moteur statistique et du marché sont des références. Tu peux t'en écarter seulement si un élément précis du contexte le justifie, et tu dois l'expliquer dans "key_factors".
5. "over_2_5" et "btts_yes" valent null si tu ne peux pas les estimer raisonnablement.
6. Français, phrases courtes et factuelles. Jamais de formulation de certitude (« pari sûr », « gain garanti », « victoire assurée »). Aucun conseil de mise.
7. "confidence" reflète la quantité et la qualité des données disponibles : "low" si des données importantes manquent.
8. Réponds uniquement par un objet json conforme au schéma demandé, sans texte autour.`;

/** Rappel du schéma pour les fournisseurs sans sortie structurée stricte (DeepSeek : mode json). */
export const SCHEMA_REMINDER = `Format de sortie (json) : ${JSON.stringify({
  probabilities: { home: 0.45, draw: 0.28, away: 0.27 },
  over_2_5: 0.52,
  btts_yes: 0.49,
  confidence: "medium",
  key_factors: ["…"],
  risks: ["…"],
  data_used: ["…"],
  missing_data: ["…"],
  summary: "…",
})}
Champs obligatoires : ${ANALYSIS_SCHEMA.required.join(", ")}. "confidence" ∈ {"low","medium","high"}.`;

export function buildUserPrompt(context: unknown): string {
  return `Analyse cette rencontre à partir du contexte suivant et renvoie ton estimation au format json.

CONTEXTE :
${JSON.stringify(context, null, 1)}`;
}

/** Message ajouté lors d'une seconde tentative après une sortie refusée par la validation. */
export function correctionPrompt(error: string): string {
  return `Ta réponse précédente a été refusée par la validation : ${error} Corrige-la et renvoie uniquement l'objet json conforme au schéma.`;
}
