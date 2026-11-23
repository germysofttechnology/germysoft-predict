/**
 * Moteur de consensus (Phase 6).
 *
 * Pas de vote majoritaire : moyenne pondérée des sources, médiane, écart,
 * écart-type et indice de désaccord. Les poids viennent de la performance
 * mesurée sur des rencontres réglées, appariée au moteur statistique et
 * rétrécie vers « poids égaux » tant que l'historique est court.
 *
 * La version faisant foi en production est la fonction SQL
 * private.consensus_compute ; cette implémentation sert la démo et
 * l'affichage. Les deux sont vérifiées sur les mêmes cas
 * (supabase/tests/consensus_vectors.json).
 */
import {
  type ConsensusConfidence,
  type ConsensusDivergence,
  type ConsensusInput,
  type ConsensusResult,
  type ConsensusSettings,
  type ConsensusWeight,
  CONSENSUS_SOURCES,
  CONSENSUS_VERSION,
  DEFAULT_CONSENSUS_SETTINGS,
  type DisagreementLevel,
  type SourceBasis,
  type UncertaintyLevel,
} from "@/types/consensus";
import type { ModelSource, OneXTwo, Selection1X2 } from "@/types/domain";

export type { DisagreementLevel };

export interface ModelEstimate {
  model: string;
  probability: number;
  weight: number;
}

export function weightedMean(estimates: ModelEstimate[]): number {
  const w = estimates.reduce((s, e) => s + e.weight, 0);
  if (w <= 0) return NaN;
  return estimates.reduce((s, e) => s + e.probability * e.weight, 0) / w;
}

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Écart max − min entre modèles. */
export const spread = (values: number[]) => (values.length ? Math.max(...values) - Math.min(...values) : NaN);

export function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const m = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1));
}

const levelOf = (index: number): DisagreementLevel => (index < 3 ? "faible" : index < 6 ? "modéré" : "élevé");

/** Indice de désaccord : écart-type des estimations, en points de probabilité. */
export function disagreementLevel(values: number[]): { index: number; level: DisagreementLevel } {
  const index = standardDeviation(values) * 100;
  return { index, level: levelOf(index) };
}

const SELECTIONS: Selection1X2[] = ["home", "draw", "away"];
const ENGINE: ModelSource = "germysoft-stats";
const order = (s: ModelSource) => CONSENSUS_SOURCES.indexOf(s);

/**
 * Poids des sources. Pour chaque IA, l'écart de log loss au moteur (mêmes rencontres)
 * est rétréci vers 0 : n / (n + k) × Δ, et ignoré sous le minimum de rencontres.
 * Poids ∝ exp(−Δ rétréci / τ), plancher puis normalisation.
 */
export function consensusWeights(
  sources: ModelSource[],
  basis: readonly SourceBasis[],
  settings: ConsensusSettings = DEFAULT_CONSENSUS_SETTINGS,
): ConsensusWeight[] {
  const rows = [...sources]
    .sort((a, b) => order(a) - order(b))
    .map((source) => {
      const b = basis.find((x) => x.source === source);
      const n = b?.nPaired ?? 0;
      const usable = source !== ENGINE && b?.deltaLogLoss != null && n >= settings.minPairedMatches;
      const shrunkDelta = usable ? (n / (n + settings.priorStrength)) * b!.deltaLogLoss! : 0;
      return {
        source,
        raw: Math.exp(-shrunkDelta / settings.tau),
        basis: (source === ENGINE ? "référence" : usable ? "performance" : "égal") as ConsensusWeight["basis"],
        nPaired: n,
        shrunkDelta,
      };
    });
  const total = rows.reduce((s, r) => s + r.raw, 0);
  const floored = rows.map((r) => Math.max(r.raw / total, settings.floorWeight));
  const t2 = floored.reduce((s, w) => s + w, 0);
  return rows.map((r, i) => ({ source: r.source, weight: floored[i] / t2, basis: r.basis, nPaired: r.nPaired, shrunkDelta: r.shrunkDelta }));
}

function confidenceOf(level: DisagreementLevel, engine: UncertaintyLevel | null, n: number): ConsensusConfidence {
  if (level === "élevé" || engine === "élevée") return "faible";
  if (level === "faible" && engine === "faible" && n >= 3) return "élevée";
  return "modérée";
}

const isProb = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;

function insufficient(reason: string, inputs: ConsensusInput[], weights: ConsensusWeight[] = []): ConsensusResult {
  return {
    status: "insufficient",
    reason,
    version: CONSENSUS_VERSION,
    sources: inputs.map((i) => i.source),
    weights,
    probabilities: null,
    median: null,
    spread: null,
    sd: null,
    over25: null,
    bttsYes: null,
    disagreementIndex: null,
    disagreementLevel: null,
    confidence: null,
    favorite: null,
    divergences: [],
    market: null,
    inputs,
  };
}

export interface ConsensusOptions {
  settings?: ConsensusSettings;
  engineUncertainty?: UncertaintyLevel | null;
  market?: OneXTwo | null;
}

/** Consensus d'une rencontre : il faut le moteur statistique (validé) et au moins une IA. */
export function computeConsensus(
  rawInputs: readonly ConsensusInput[],
  basis: readonly SourceBasis[],
  options: ConsensusOptions = {},
): ConsensusResult {
  const settings = options.settings ?? DEFAULT_CONSENSUS_SETTINGS;
  const inputs = rawInputs
    .filter((i) => CONSENSUS_SOURCES.includes(i.source) && SELECTIONS.every((s) => isProb(i.probabilities?.[s])))
    .sort((a, b) => order(a.source) - order(b.source));
  if (!inputs.some((i) => i.source === ENGINE)) {
    return insufficient("Le moteur statistique n'a pas publié d'estimation validée : pas de consensus sans cette référence.", inputs);
  }
  if (inputs.length < 2) return insufficient("Aucune analyse IA valide pour cette rencontre : le consensus attend au moins une IA.", inputs);

  const weights = consensusWeights(
    inputs.map((i) => i.source),
    basis,
    settings,
  );
  const w = (s: ModelSource) => weights.find((x) => x.source === s)!.weight;

  const agg = (sel: Selection1X2) => inputs.reduce((sum, i) => sum + w(i.source) * i.probabilities[sel], 0);
  const rawP = { home: agg("home"), draw: agg("draw"), away: agg("away") };
  const total = rawP.home + rawP.draw + rawP.away;
  const probabilities: OneXTwo = { home: rawP.home / total, draw: rawP.draw / total, away: rawP.away / total };

  const per = (f: (v: number[]) => number): OneXTwo => ({
    home: f(inputs.map((i) => i.probabilities.home)),
    draw: f(inputs.map((i) => i.probabilities.draw)),
    away: f(inputs.map((i) => i.probabilities.away)),
  });
  const sd = per(standardDeviation);
  const disagreementIndex = Math.max(sd.home, sd.draw, sd.away) * 100;
  const level = levelOf(disagreementIndex);

  const secondary = (pick: (i: ConsensusInput) => number | null) => {
    const avail = inputs.filter((i) => isProb(pick(i)));
    if (avail.length < 2) return null;
    const tw = avail.reduce((s, i) => s + w(i.source), 0);
    return avail.reduce((s, i) => s + w(i.source) * pick(i)!, 0) / tw;
  };

  const favorite = SELECTIONS.reduce((best, s) => (probabilities[s] > probabilities[best] ? s : best), "home" as Selection1X2);

  const divergences: ConsensusDivergence[] = [];
  for (const i of inputs) {
    let sel: Selection1X2 = "home";
    let max = -1;
    for (const s of SELECTIONS) {
      const d = Math.abs(i.probabilities[s] - probabilities[s]);
      if (d > max) {
        max = d;
        sel = s;
      }
    }
    if (max * 100 >= settings.divergencePoints) {
      divergences.push({
        source: i.source,
        selection: sel,
        sourceProbability: i.probabilities[sel],
        consensusProbability: probabilities[sel],
        diffPoints: (i.probabilities[sel] - probabilities[sel]) * 100,
        factors: i.factors.slice(0, 2),
      });
    }
  }

  const market =
    options.market && SELECTIONS.every((s) => isProb(options.market![s]))
      ? {
          probabilities: options.market,
          diffPoints: {
            home: (probabilities.home - options.market.home) * 100,
            draw: (probabilities.draw - options.market.draw) * 100,
            away: (probabilities.away - options.market.away) * 100,
          },
        }
      : null;

  return {
    status: "published",
    reason: null,
    version: CONSENSUS_VERSION,
    sources: inputs.map((i) => i.source),
    weights,
    probabilities,
    median: per(median),
    spread: per(spread),
    sd,
    over25: secondary((i) => i.over25),
    bttsYes: secondary((i) => i.bttsYes),
    disagreementIndex,
    disagreementLevel: level,
    confidence: confidenceOf(level, options.engineUncertainty ?? null, inputs.length),
    favorite,
    divergences,
    market,
    inputs,
    engineUncertainty: options.engineUncertainty ?? null,
  };
}
