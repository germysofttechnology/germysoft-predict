/**
 * Registre des modèles du moteur.
 *
 * Chaque modèle implémente la même interface : il est entraîné sur un
 * historique arrêté à une date, puis prédit le 1X2 d'une rencontre. Le
 * pipeline les valide tous de la même manière (validation chronologique) et
 * n'admet dans l'ensemble que ceux qui font mieux que la référence.
 *
 * Pour ajouter un modèle entraîné ailleurs (par exemple un réseau ou un
 * modèle de gradient boosting plus riche), il suffit de fournir une
 * définition supplémentaire : voir `trainedSoftmaxModel`, qui charge des
 * coefficients enregistrés dans la table `engine_models`.
 */
import { fitBoosting, predictBoosting } from "./boosting.ts";
import { fitRho, type RhoFit, scoreMatrix } from "./dixonColes.ts";
import { FEATURE_NAMES, type Sample } from "./indicators.ts";
import { fitOrdinalLogistic, predictOrdinal } from "./logistic.ts";
import { oneXTwo } from "./markets.ts";
import { type Outcome, outcomeOf, type P3, softmax } from "./math.ts";
import { expectedGoals, fitRatings, type RatingsModel } from "./ratings.ts";
import type { EngineSettings, HistoricalMatch } from "./types.ts";

export interface TrainingContext {
  /** Historique trié, uniquement des matchs antérieurs à `asOf`. */
  history: readonly HistoricalMatch[];
  /** Indicateurs avant chaque match de `history` (même ordre). */
  samples: readonly Sample[];
  asOf: number;
  settings: EngineSettings;
}

/** Composants partagés, estimés une seule fois par contexte d'entraînement. */
export interface SharedFit {
  ratings: RatingsModel;
  rho: RhoFit;
}

export interface PredictionTarget {
  home: string;
  away: string;
  sample: Sample;
}

export interface FittedModel {
  predict(target: PredictionTarget): P3 | null;
  parameters?: Record<string, unknown>;
}

export interface ModelDefinition {
  id: string;
  label: string;
  family: string;
  description: string;
  /** Renvoie null si les données ne suffisent pas à entraîner ce modèle. */
  fit(ctx: TrainingContext, shared: SharedFit): FittedModel | null;
}

export function fitShared(ctx: Pick<TrainingContext, "history" | "asOf" | "settings">): SharedFit {
  const ratings = fitRatings(ctx.history, { asOf: ctx.asOf, halfLifeDays: ctx.settings.halfLifeDays, priorMatches: ctx.settings.priorMatches });
  const rho = fitRho(ctx.history, ratings, { asOf: ctx.asOf, halfLifeDays: ctx.settings.halfLifeDays });
  return { ratings, rho };
}

/** Échantillons exploitables : les deux équipes ont déjà au moins 3 matchs (indicateurs stabilisés). */
function trainingSet(ctx: TrainingContext, features: (x: number[]) => number[]) {
  const X: number[][] = [];
  const y: Outcome[] = [];
  ctx.history.forEach((m, i) => {
    const s = ctx.samples[i];
    if (!s || s.homeCount < 3 || s.awayCount < 3) return;
    X.push(features(s.x));
    y.push(outcomeOf(m.homeGoals, m.awayGoals));
  });
  return { X, y };
}

export const poissonModel: ModelDefinition = {
  id: "poisson",
  label: "Poisson bayésien",
  family: "Modèle de buts",
  description: "Forces offensives et défensives avec a priori Gamma et pondération temporelle ; scores indépendants.",
  fit(_ctx, shared) {
    if (shared.ratings.matches < 30) return null;
    return {
      predict: ({ home, away }) => {
        const xg = expectedGoals(shared.ratings, home, away);
        return oneXTwo(scoreMatrix(xg.home, xg.away, 0));
      },
      parameters: { base: shared.ratings.base, homeAdvantage: shared.ratings.homeAdvantage, iterations: shared.ratings.iterations },
    };
  },
};

export const dixonColesModel: ModelDefinition = {
  id: "dixon-coles",
  label: "Dixon-Coles",
  family: "Modèle de buts",
  description: "Même modèle de buts, avec la correction des scores serrés (0-0, 1-0, 0-1, 1-1) estimée sur l'historique.",
  fit(_ctx, shared) {
    if (shared.ratings.matches < 30) return null;
    return {
      predict: ({ home, away }) => {
        const xg = expectedGoals(shared.ratings, home, away);
        return oneXTwo(scoreMatrix(xg.home, xg.away, shared.rho.rho));
      },
      parameters: { rho: shared.rho.rho },
    };
  },
};

export const eloLogisticModel: ModelDefinition = {
  id: "elo-logistic",
  label: "Elo + régression logistique",
  family: "Classement",
  description: "Notes Elo chronologiques (écart de buts pris en compte), converties en 1X2 par une régression logistique ordinale.",
  fit(ctx) {
    const { X, y } = trainingSet(ctx, (x) => [x[0]]);
    if (X.length < 100) return null;
    const model = fitOrdinalLogistic(X, y);
    return {
      predict: ({ sample }) => predictOrdinal(model, [sample.x[0]]),
      parameters: { beta: model.beta, thresholds: [model.theta1, model.theta2], samples: model.n },
    };
  },
};

export const gradientBoostingModel: ModelDefinition = {
  id: "gradient-boosting",
  label: "Gradient boosting",
  family: "Apprentissage automatique",
  description: "Souches de décision sur l'Elo et la forme récente ; nombre d'itérations choisi par arrêt précoce.",
  fit(ctx) {
    const { X, y } = trainingSet(ctx, (x) => x);
    if (X.length < ctx.settings.minBoostingSamples) return null;
    const model = fitBoosting(X, y);
    return {
      predict: ({ sample }) => predictBoosting(model, sample.x),
      parameters: { rounds: model.rounds.length, samples: X.length, features: [...FEATURE_NAMES] },
    };
  },
};

export const BUILT_IN_MODELS: readonly ModelDefinition[] = [poissonModel, dixonColesModel, eloLogisticModel, gradientBoostingModel];

/** Description publique des composants du moteur (registre affiché dans l'administration). */
export const ENGINE_COMPONENTS = [
  ...BUILT_IN_MODELS.map((m) => ({ id: m.id, label: m.label, family: m.family, description: m.description })),
  {
    id: "calibration",
    label: "Calibration",
    family: "Post-traitement",
    description: "Mise à l'échelle par température de l'ensemble, ajustée hors échantillon.",
  },
  {
    id: "monte-carlo",
    label: "Monte-Carlo",
    family: "Simulation",
    description: "10 000 à 100 000 tirages avec incertitude sur les forces des équipes.",
  },
] as const;

export interface TrainedSoftmaxDefinition {
  id: string;
  label: string;
  /** 3 lignes (domicile, nul, extérieur) × 6 coefficients, dans l'ordre de FEATURE_NAMES. */
  weights: number[][];
  bias: number[];
}

/** Modèle pré-entraîné (coefficients chargés depuis la base) : validé comme les autres avant usage. */
export function trainedSoftmaxModel(def: TrainedSoftmaxDefinition): ModelDefinition | null {
  const ok =
    def.weights.length === 3 &&
    def.weights.every((r) => r.length === FEATURE_NAMES.length && r.every(Number.isFinite)) &&
    def.bias.length === 3 &&
    def.bias.every(Number.isFinite);
  if (!ok) return null;
  return {
    id: def.id,
    label: def.label,
    family: "Modèle entraîné",
    description: "Coefficients pré-entraînés chargés depuis le registre des modèles.",
    fit: () => ({
      predict: ({ sample }) => {
        const z = def.weights.map((row, k) => def.bias[k] + row.reduce((s, w, j) => s + w * sample.x[j], 0));
        const p = softmax(z);
        return [p[0], p[1], p[2]];
      },
    }),
  };
}
