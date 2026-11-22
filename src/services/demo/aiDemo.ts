/**
 * Analyses IA de DÉMONSTRATION.
 *
 * Aucun fournisseur d'IA n'est appelé : les textes sont assemblés à partir des
 * données fictives de la rencontre (moteur, cotes, qualité des données) et
 * signalés comme tels dans l'interface. Ils montrent la forme des analyses
 * réelles produites par le GermySoft AI Orchestrator.
 */
import { formatDecimal, formatPercent } from "@/lib/format";
import { hashSeed, mulberry32 } from "@/lib/stats/rng";
import { emptyAiAnalyses } from "@/services/data/aiView";
import { AI_PROVIDER_ORDER, type AiConfidence, type AiProvider, type MatchAiAnalyses } from "@/types/ai";
import { DATA_FIELD_LABELS, type MatchInsight } from "@/types/domain";

const DEMO_MODELS: Record<AiProvider, string> = {
  openai: "exemple-gpt",
  anthropic: "exemple-claude",
  deepseek: "exemple-deepseek",
};

const clamp = (x: number) => Math.min(0.95, Math.max(0.05, x));

export function demoAiAnalyses(insight: MatchInsight): MatchAiAnalyses {
  const out = emptyAiAnalyses(insight.match.id, true);
  if (insight.match.status !== "scheduled" && insight.aiEstimates.length === 0) return out;
  const rng = mulberry32(hashSeed(`germysoft-ai-demo:${insight.match.id}`));
  const home = insight.match.home.name;
  const away = insight.match.away.name;
  const engine = insight.engine?.status === "published" ? insight.engine : null;
  const missing = insight.match.dataQuality.missing.map((f) => DATA_FIELD_LABELS[f]);
  const createdAt = insight.aiEstimates[0]?.createdAt ?? new Date().toISOString();
  out.lastRunAt = insight.aiEstimates.length ? createdAt : null;

  for (const provider of AI_PROVIDER_ORDER) {
    const est = insight.aiEstimates.find((e) => e.source === provider);
    if (!est) continue;
    const p = est.probabilities;
    const fav = p.home >= p.away ? home : away;
    const favP = Math.max(p.home, p.away);
    const over25 = insight.stats ? clamp(insight.stats.over25 + (rng() - 0.5) * 0.08) : null;
    const bttsYes = insight.stats ? clamp(insight.stats.bttsYes + (rng() - 0.5) * 0.08) : null;
    const confidence: AiConfidence = missing.length >= 4 ? "low" : engine?.uncertainty?.level === "faible" ? "high" : "medium";

    const keyFactors = [
      engine?.probabilities
        ? `Moteur statistique : ${formatPercent(engine.probabilities.home, 0)} / ${formatPercent(engine.probabilities.draw, 0)} / ${formatPercent(engine.probabilities.away, 0)}.`
        : "Aucune estimation publiée par le moteur statistique.",
      insight.marketProbabilities
        ? `Marché sans marge : ${formatPercent(insight.marketProbabilities.home, 0)} pour ${home}.`
        : "Aucune cote disponible pour comparer au marché.",
      engine?.expectedGoals
        ? `Buts attendus ${formatDecimal(engine.expectedGoals.home, 2)} – ${formatDecimal(engine.expectedGoals.away, 2)}.`
        : "Buts attendus non disponibles.",
    ];
    const risks = [
      ...(missing.length ? [`Données absentes : ${missing.slice(0, 3).join(", ").toLowerCase()}.`] : []),
      engine?.uncertainty ? `Incertitude ${engine.uncertainty.level} selon le moteur.` : "Incertitude non évaluée.",
    ];

    out.providers[provider].success = {
      provider,
      model: DEMO_MODELS[provider],
      status: "success",
      analysis: {
        probabilities: p,
        over25,
        bttsYes,
        confidence,
        keyFactors,
        risks,
        dataUsed: ["Moteur statistique", ...(insight.marketProbabilities ? ["Cotes"] : []), "Qualité des données"],
        missingData: missing,
        summary: `Exemple fictif. ${fav} est estimé favori à ${formatPercent(favP, 0)}, dans la lignée du moteur statistique. L'estimation reste prudente : ${
          missing.length ? "plusieurs informations manquent" : "le football reste incertain"
        }.`,
      },
      error: null,
      createdAt,
      latencyMs: Math.round(2000 + rng() * 6000),
      promptVersion: "démo",
      warnings: [],
    };
  }
  return out;
}
