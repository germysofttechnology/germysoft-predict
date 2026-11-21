/**
 * Moteur statistique GermySoft — point d'entrée public.
 * Indépendant des IA : il n'utilise que l'historique des résultats.
 */
export * from "./types.ts";
export { runEngine, cleanHistory, applyTemperature, fitWeights, fitTemperature, assessUncertainty } from "./pipeline.ts";
export { BUILT_IN_MODELS, ENGINE_COMPONENTS, trainedSoftmaxModel, type ModelDefinition, type TrainedSoftmaxDefinition } from "./registry.ts";
export { fitRatings, expectedGoals, decayWeight, type RatingsModel, type TeamStrength } from "./ratings.ts";
export { fitRho, scoreMatrix, tau } from "./dixonColes.ts";
export { computeIndicators, eloExpected, goalMultiplier, FEATURE_NAMES } from "./indicators.ts";
export { fitOrdinalLogistic, predictOrdinal } from "./logistic.ts";
export { fitBoosting, predictBoosting } from "./boosting.ts";
export { deriveMarkets, oneXTwo, reshapeTo1X2, marginFreeProbabilities, expectedValue, topScores, compactMatrix } from "./markets.ts";
export { simulateMatch } from "./montecarlo.ts";
export { mulberry32, hashSeed, samplePoisson, sampleGamma, poissonPmf, outcomeOf, logLoss3, brier3, type P3, type Outcome } from "./math.ts";
