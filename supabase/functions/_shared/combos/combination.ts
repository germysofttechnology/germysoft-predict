/**
 * Évaluation et génération de combinaisons.
 *
 *  - Sélections de rencontres différentes : supposées indépendantes (produit).
 *  - Sélections d'une même rencontre : probabilité jointe exacte, calculée sur
 *    la matrice des scores — c'est là que se trouvent les corrélations.
 *  - Paires incompatibles (probabilité jointe nulle) refusées ; paires
 *    redondantes (l'une implique l'autre) signalées et écartées du générateur.
 *  - Cote d'un combiné classique (produit des cotes) et espérance seulement
 *    si chaque sélection est cotée et qu'aucune rencontre n'apparaît deux fois.
 */
import { jointProbability, type MatchModel, type Quote } from "./model.ts";
import {
  FAMILY_LABELS,
  legKey,
  legLabel,
  type LegSpec,
  type MarketFamily,
  predicateFor,
  quoteKey,
  type ScorePredicate,
  selectionsOf,
} from "./selections.ts";

export type Relation = "exclusive" | "implied" | "positive" | "negative" | "weak";

export interface Correlation {
  /** Indices des deux sélections dans la combinaison */
  a: number;
  b: number;
  relation: Relation;
  /** P(A et B) / (P(A) × P(B)) */
  lift: number | null;
  joint: number;
}

export interface EvaluatedLeg {
  spec: LegSpec;
  label: string;
  matchLabel: string;
  kickoff: string;
  probability: number;
  quote: Quote | null;
}

export interface Combination {
  key: string;
  legs: EvaluatedLeg[];
  /** Probabilité exacte (corrélations intra-match comprises, indépendance entre rencontres) */
  probability: number;
  /** Produit des probabilités individuelles, pour mesurer l'effet des corrélations */
  independentProbability: number;
  fairOdds: number | null;
  offeredOdds: number | null;
  expectedValue: number | null;
  marketProbability: number | null;
  correlations: Correlation[];
  sameMatch: boolean;
  matches: number;
  minDataQuality: number | null;
  uncertainties: string[];
  warnings: string[];
}

export type Evaluation = { ok: true; combination: Combination } | { ok: false; error: string };

export const RELATION_LABELS: Record<Relation, string> = {
  exclusive: "incompatibles",
  implied: "redondantes",
  positive: "corrélation positive",
  negative: "corrélation négative",
  weak: "corrélation faible",
};

export function relationOf(pA: number, pB: number, joint: number): { relation: Relation; lift: number | null } {
  if (joint < 1e-12) return { relation: "exclusive", lift: 0 };
  if (Math.abs(joint - Math.min(pA, pB)) < 1e-9) return { relation: "implied", lift: joint / (pA * pB) };
  const lift = joint / (pA * pB);
  return { relation: lift > 1.05 ? "positive" : lift < 0.95 ? "negative" : "weak", lift };
}

const matchLabel = (m: MatchModel) => `${m.home} – ${m.away}`;

export function evaluate(models: ReadonlyMap<string, MatchModel>, specs: readonly LegSpec[]): Evaluation {
  if (!specs.length) return { ok: false, error: "Ajoutez au moins une sélection." };
  if (specs.length > 12) return { ok: false, error: "12 sélections au maximum." };
  const keys = new Set<string>();
  const preds: ScorePredicate[] = [];
  const legs: EvaluatedLeg[] = [];
  for (const s of specs) {
    const k = legKey(s);
    if (keys.has(k)) return { ok: false, error: `Sélection en double : ${legLabel(s.market, s.selection)}.` };
    keys.add(k);
    const m = models.get(s.matchId);
    if (!m)
      return { ok: false, error: "Rencontre sans estimation publiée par le moteur statistique : elle ne peut pas entrer dans une combinaison." };
    const f = predicateFor(s.market, s.selection);
    if (!f) return { ok: false, error: `Sélection non combinable : ${s.market} ${s.selection}.` };
    const probability = jointProbability(m.cells, [f]);
    if (probability < 1e-9)
      return { ok: false, error: `« ${legLabel(s.market, s.selection)} » a une probabilité nulle selon la matrice du moteur pour ${matchLabel(m)}.` };
    preds.push(f);
    legs.push({
      spec: s,
      label: legLabel(s.market, s.selection),
      matchLabel: matchLabel(m),
      kickoff: m.kickoff,
      probability,
      quote: m.quotes[quoteKey(s.market, s.selection)] ?? null,
    });
  }

  // Regroupement par rencontre : probabilité jointe exacte dans chaque groupe
  const groups = new Map<string, number[]>();
  legs.forEach((l, i) => groups.set(l.spec.matchId, [...(groups.get(l.spec.matchId) ?? []), i]));
  const correlations: Correlation[] = [];
  let probability = 1;
  for (const [matchId, idx] of groups) {
    const m = models.get(matchId)!;
    for (let x = 0; x < idx.length; x++) {
      for (let y = x + 1; y < idx.length; y++) {
        const a = idx[x];
        const b = idx[y];
        const joint = jointProbability(m.cells, [preds[a], preds[b]]);
        const r = relationOf(legs[a].probability, legs[b].probability, joint);
        correlations.push({ a, b, joint, ...r });
        if (r.relation === "exclusive") {
          return {
            ok: false,
            error: `Sélections incompatibles sur ${matchLabel(m)} : « ${legs[a].label} » et « ${legs[b].label} » ne peuvent pas être gagnantes ensemble.`,
          };
        }
      }
    }
    probability *= jointProbability(
      m.cells,
      idx.map((i) => preds[i]),
    );
  }

  const independentProbability = legs.reduce((p, l) => p * l.probability, 1);
  const sameMatch = [...groups.values()].some((g) => g.length > 1);
  const allQuoted = legs.every((l) => l.quote);
  const offeredOdds = allQuoted && !sameMatch ? legs.reduce((o, l) => o * l.quote!.best, 1) : null;
  const allFair = legs.every((l) => l.quote?.fair != null);
  const qualities = [...groups.keys()].map((id) => models.get(id)!.dataQuality).filter((q): q is number => q != null);

  const warnings: string[] = [];
  if (sameMatch) {
    warnings.push(
      "Plusieurs sélections d'une même rencontre : elles sont corrélées. Un combiné classique ne les accepte généralement pas, et le produit des cotes ne s'applique pas.",
    );
  }
  for (const c of correlations.filter((x) => x.relation === "implied")) {
    warnings.push(`« ${legs[c.a].label} » et « ${legs[c.b].label} » sont redondantes : l'une implique l'autre.`);
  }
  if (offeredOdds != null && new Set(legs.map((l) => l.quote!.bookmaker)).size > 1) {
    warnings.push("Meilleures cotes observées chez des bookmakers différents : aucun ticket unique ne les réunit forcément.");
  }
  if (qualities.some((q) => q < 50)) warnings.push("Au moins une rencontre a une qualité de données inférieure à 50 %.");

  return {
    ok: true,
    combination: {
      key: [...keys].sort().join(","),
      legs,
      probability,
      independentProbability,
      fairOdds: probability > 1e-9 ? 1 / probability : null,
      offeredOdds,
      expectedValue: offeredOdds != null ? probability * offeredOdds - 1 : null,
      marketProbability: allFair && !sameMatch ? legs.reduce((p, l) => p * l.quote!.fair!, 1) : null,
      correlations,
      sameMatch,
      matches: groups.size,
      minDataQuality: qualities.length ? Math.min(...qualities) : null,
      uncertainties: [...new Set([...groups.keys()].map((id) => models.get(id)!.uncertainty).filter((u): u is string => Boolean(u)))],
      warnings,
    },
  };
}

// ─── Générateur ─────────────────────────────────────────────────────

export type Objective = "probability" | "expected_value" | "target_odds";

export interface GenerateOptions {
  matchIds: string[];
  families: MarketFamily[];
  minLegs: number;
  maxLegs: number;
  minLegProbability: number;
  /** Écarte les sélections quasi certaines (par défaut au-delà de 99,5 %) */
  maxLegProbability?: number;
  minCombinationProbability: number;
  allowSameMatch: boolean;
  objective: Objective;
  targetOdds?: number | null;
  mode: "auto" | "exhaustive" | "optimized";
  limit: number;
  maxPool?: number;
}

export interface GenerateResult {
  combinations: Combination[];
  mode: "exhaustive" | "optimized";
  poolSize: number;
  explored: number;
  truncated: boolean;
  notes: string[];
}

export const GENERATOR_LIMITS = { maxPool: 40, maxLegs: 8, exhaustiveBudget: 150_000, beamWidth: 250, maxResults: 25 };

interface PoolLeg {
  spec: LegSpec;
  matchId: string;
  pred: ScorePredicate;
  p: number;
  quote: Quote | null;
}

function binomial(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/** Sélections candidates : familles choisies, probabilité minimale, cote exigée selon l'objectif. */
export function buildPool(models: ReadonlyMap<string, MatchModel>, o: GenerateOptions): PoolLeg[] {
  const needsOdds = o.objective !== "probability";
  const maxPool = Math.min(o.maxPool ?? GENERATOR_LIMITS.maxPool, GENERATOR_LIMITS.maxPool);
  const rank = (l: PoolLeg) => (o.objective === "expected_value" && l.quote ? l.p * l.quote.best : l.p);
  const ids = o.matchIds.filter((id) => models.has(id));
  // Plafond par rencontre : toutes les rencontres choisies restent représentées
  const perMatch = Math.max(3, Math.ceil((maxPool * 1.5) / Math.max(1, ids.length)));
  const pool: PoolLeg[] = [];
  for (const id of ids) {
    const m = models.get(id)!;
    const local: PoolLeg[] = [];
    for (const fam of new Set(o.families)) {
      if (!(fam in FAMILY_LABELS)) continue;
      for (const { market, selection } of selectionsOf(fam)) {
        const pred = predicateFor(market, selection)!;
        const p = jointProbability(m.cells, [pred]);
        const quote = m.quotes[quoteKey(market, selection)] ?? null;
        if (p < o.minLegProbability || p > Math.min(o.maxLegProbability ?? 0.995, 0.995)) continue;
        if (needsOdds && !quote) continue;
        local.push({ spec: { matchId: id, market, selection }, matchId: id, pred, p, quote });
      }
    }
    pool.push(...local.sort((a, b) => rank(b) - rank(a)).slice(0, perMatch));
  }
  return pool.sort((a, b) => rank(b) - rank(a)).slice(0, maxPool);
}

export function generate(models: ReadonlyMap<string, MatchModel>, options: GenerateOptions): GenerateResult {
  const o: GenerateOptions = {
    ...options,
    minLegs: Math.max(1, Math.min(options.minLegs, GENERATOR_LIMITS.maxLegs)),
    maxLegs: Math.max(1, Math.min(Math.max(options.maxLegs, options.minLegs), GENERATOR_LIMITS.maxLegs)),
    limit: Math.max(1, Math.min(options.limit, GENERATOR_LIMITS.maxResults)),
  };
  const notes: string[] = [];
  const pool = buildPool(models, o);
  const n = pool.length;
  if (o.objective !== "probability") notes.push("Seules les sélections cotées par au moins un bookmaker sont retenues pour cet objectif.");
  if (o.objective !== "probability" && o.allowSameMatch)
    notes.push("Les combinaisons d'une même rencontre n'ont pas de cote de combiné : elles sont exclues de cet objectif.");
  if (n === 0)
    return {
      combinations: [],
      mode: "exhaustive",
      poolSize: 0,
      explored: 0,
      truncated: false,
      notes: [...notes, "Aucune sélection ne respecte les critères."],
    };

  // Relations entre sélections d'une même rencontre
  const blocked = new Set<string>();
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (pool[i].matchId !== pool[j].matchId) continue;
      const m = models.get(pool[i].matchId)!;
      const r = relationOf(pool[i].p, pool[j].p, jointProbability(m.cells, [pool[i].pred, pool[j].pred]));
      if (!o.allowSameMatch || r.relation === "exclusive" || r.relation === "implied") blocked.add(`${i}|${j}`);
    }
  }
  const compatible = (chosen: number[], j: number) => chosen.every((i) => !blocked.has(i < j ? `${i}|${j}` : `${j}|${i}`));

  const cache = new Map<string, number>();
  const groupProbability = (matchId: string, idx: number[]) => {
    if (idx.length === 1) return pool[idx[0]].p;
    const k = `${matchId}#${idx.join(",")}`;
    let v = cache.get(k);
    if (v === undefined) {
      v = jointProbability(
        models.get(matchId)!.cells,
        idx.map((i) => pool[i].pred),
      );
      cache.set(k, v);
    }
    return v;
  };
  const probabilityOf = (chosen: number[]) => {
    const groups = new Map<string, number[]>();
    for (const i of chosen) groups.set(pool[i].matchId, [...(groups.get(pool[i].matchId) ?? []), i]);
    let p = 1;
    for (const [id, idx] of groups) p *= groupProbability(id, idx);
    return { p, sameMatch: [...groups.values()].some((g) => g.length > 1) };
  };
  const oddsOf = (chosen: number[]) => (chosen.every((i) => pool[i].quote) ? chosen.reduce((x, i) => x * pool[i].quote!.best, 1) : null);

  /** Score de l'objectif, ou null si la combinaison ne le satisfait pas. */
  const score = (chosen: number[], p: number, sameMatch: boolean): number | null => {
    if (p < o.minCombinationProbability) return null;
    if (o.objective === "probability") return p;
    if (sameMatch) return null;
    const odds = oddsOf(chosen);
    if (odds == null) return null;
    if (o.objective === "expected_value") return p * odds - 1;
    return odds >= (o.targetOdds ?? 1) ? p : null;
  };

  const top: { chosen: number[]; s: number }[] = [];
  const consider = (chosen: number[], s: number) => {
    if (top.length >= o.limit && s <= top[top.length - 1].s) return;
    top.push({ chosen: [...chosen], s });
    top.sort((a, b) => b.s - a.s);
    if (top.length > o.limit) top.pop();
  };

  let total = 0;
  for (let k = o.minLegs; k <= o.maxLegs; k++) total += binomial(n, k);
  const mode: "exhaustive" | "optimized" = o.mode === "auto" ? (total <= GENERATOR_LIMITS.exhaustiveBudget ? "exhaustive" : "optimized") : o.mode;
  let explored = 0;
  let truncated = false;

  if (mode === "exhaustive") {
    const chosen: number[] = [];
    const dfs = (start: number) => {
      if (explored >= GENERATOR_LIMITS.exhaustiveBudget * 2) {
        truncated = true;
        return;
      }
      for (let j = start; j < n; j++) {
        if (!compatible(chosen, j)) continue;
        chosen.push(j);
        const r = probabilityOf(chosen);
        explored++;
        // Ajouter une sélection ne peut que réduire la probabilité : élagage sûr
        if (r.p >= o.minCombinationProbability) {
          if (chosen.length >= o.minLegs) {
            const s = score(chosen, r.p, r.sameMatch);
            if (s != null) consider(chosen, s);
          }
          if (chosen.length < o.maxLegs) dfs(j + 1);
        }
        chosen.pop();
        if (truncated) return;
      }
    };
    dfs(0);
    if (truncated)
      notes.push(
        "Exploration exhaustive interrompue à la limite de calcul : résultats partiels, essayez le mode optimisé ou réduisez les rencontres.",
      );
  } else {
    notes.push(
      `Recherche optimisée en faisceau (${GENERATOR_LIMITS.beamWidth} combinaisons conservées à chaque taille) : très bonnes combinaisons, sans garantie d'avoir la meilleure absolue.`,
    );
    let beam: { chosen: number[]; p: number }[] = [{ chosen: [], p: 1 }];
    for (let size = 1; size <= o.maxLegs; size++) {
      const next: { chosen: number[]; p: number; h: number }[] = [];
      for (const b of beam) {
        const start = b.chosen.length ? b.chosen[b.chosen.length - 1] + 1 : 0;
        for (let j = start; j < n; j++) {
          if (!compatible(b.chosen, j)) continue;
          const chosen = [...b.chosen, j];
          const r = probabilityOf(chosen);
          explored++;
          if (r.p < o.minCombinationProbability) continue;
          if (size >= o.minLegs) {
            const s = score(chosen, r.p, r.sameMatch);
            if (s != null) consider(chosen, s);
          }
          const odds = oddsOf(chosen);
          next.push({ chosen, p: r.p, h: o.objective === "probability" || odds == null ? r.p : r.p * odds });
        }
      }
      if (!next.length) break;
      // Diversité : meilleures probabilités et meilleurs produits probabilité × cote
      const byP = [...next].sort((a, b) => b.p - a.p).slice(0, GENERATOR_LIMITS.beamWidth);
      const byH = [...next].sort((a, b) => b.h - a.h).slice(0, GENERATOR_LIMITS.beamWidth);
      const seen = new Set<string>();
      beam = [...byP, ...byH].filter((x) => {
        const k = x.chosen.join(",");
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
  }

  const combinations = top
    .map((t) =>
      evaluate(
        models,
        t.chosen.map((i) => pool[i].spec),
      ),
    )
    .filter((e): e is { ok: true; combination: Combination } => e.ok)
    .map((e) => e.combination);
  return { combinations, mode, poolSize: n, explored, truncated, notes };
}
