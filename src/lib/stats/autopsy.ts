/**
 * Autopsie d'une prédiction (Phase 9) : ce que la prédiction disait avant le
 * match, ce qui s'est passé, et les faits mesurables qui les relient.
 *
 * Règle : uniquement des faits tirés des données enregistrées (prédictions,
 * sortie du moteur, cotes, analyses IA, value bets). Aucune cause n'est
 * inventée : l'autopsie ne parle jamais de blessure, de tactique ou d'arbitrage.
 */
import type { OneXTwo } from "@/types/domain";
import type { HistoryMatch, HistoryPrediction, PredictionKind } from "@/types/history";
import { marketLabel, regularScore, selectionLabel } from "./settlement";

export interface AutopsyInput {
  match: HistoryMatch & { competitionKind: string };
  kind: PredictionKind;
  /** Jeux de prédictions de la source, du plus ancien au plus récent (tous avant le coup d'envoi). */
  versions: { recordedAt: string; predictions: HistoryPrediction[] }[];
  engine: {
    expectedGoals: { home: number; away: number } | null;
    topScores: { home: number; away: number; probability: number }[];
    scoreMatrix: { goals: number; cells: number[][]; other: number } | null;
    uncertaintyLevel: string | null;
    reasons: string[];
  } | null;
  dataQuality: number | null;
  /** Probabilités 1X2 sans marge à l'ouverture et à la clôture. */
  odds: { opening: OneXTwo | null; closing: OneXTwo | null };
  ai: { source: string; probabilities: OneXTwo }[];
  valueBets: { market: string; selection: string; firstOdds: number; result: string | null }[];
}

export type SurpriseLevel = "expected" | "plausible" | "surprise" | "big_surprise";

export const SURPRISE_LABELS: Record<SurpriseLevel, string> = {
  expected: "Issue attendue",
  plausible: "Issue plausible",
  surprise: "Surprise",
  big_surprise: "Grosse surprise",
};

/**
 * Seuils sur la probabilité donnée à l'issue réelle (1X2). Un nul dépasse
 * rarement 30 % : à 25 % il reste « plausible », pas une surprise.
 */
export function surpriseLevel(p: number): SurpriseLevel {
  if (p >= 0.5) return "expected";
  if (p >= 0.25) return "plausible";
  if (p >= 0.12) return "surprise";
  return "big_surprise";
}

export interface Autopsy {
  available: boolean;
  /** Motif quand l'autopsie n'est pas possible (match à venir, non réglé, annulé). */
  reason: string | null;
  score: { home: number; away: number; decidedIn: HistoryMatch["decidedIn"]; finalHome: number | null; finalAway: number | null } | null;
  outcome: keyof OneXTwo | null;
  verdict: {
    probability: number;
    level: SurpriseLevel;
    favorite: { selection: keyof OneXTwo; probability: number };
    favoriteHit: boolean;
  } | null;
  scores: { logLoss: number; brier: number; marketLogLoss: number | null; marketBrier: number | null; closerThanMarket: boolean | null } | null;
  goals: { expected: { home: number; away: number }; actual: { home: number; away: number } } | null;
  exactScore: { probability: number | null; rank: number | null } | null;
  evolution: { versions: number; first: OneXTwo; last: OneXTwo; towardOutcome: number } | null;
  market: { opening: OneXTwo | null; closing: OneXTwo | null; towardOutcome: number | null } | null;
  markets: {
    market: string;
    label: string;
    selection: string;
    selectionLabel: string;
    probability: number;
    status: string;
    closingOdds: number | null;
  }[];
  ai: { source: string; probability: number; closest: boolean }[];
  valueBets: { label: string; firstOdds: number; result: string | null }[];
  context: { uncertaintyLevel: string | null; dataQuality: number | null; reasons: string[] };
  lessons: string[];
}

const SELS: (keyof OneXTwo)[] = ["home", "draw", "away"];
const pts = (x: number) =>
  `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} pts`;
const num1 = (x: number) => x.toLocaleString("fr-FR", { maximumFractionDigits: 1, minimumFractionDigits: 1 });

function oneXTwo(preds: HistoryPrediction[]): OneXTwo | null {
  const get = (s: string) => preds.find((p) => p.market === "FT_1X2" && p.selection === s)?.probability;
  const h = get("home");
  const d = get("draw");
  const a = get("away");
  return h != null && d != null && a != null ? { home: h, draw: d, away: a } : null;
}

const logLoss = (p: number) => -Math.log(Math.min(1 - 1e-12, Math.max(1e-12, p)));
const brier = (v: OneXTwo, outcome: keyof OneXTwo) => SELS.reduce((s, k) => s + (v[k] - (k === outcome ? 1 : 0)) ** 2, 0);

export function buildAutopsy(input: AutopsyInput): Autopsy {
  const empty = (reason: string): Autopsy => ({
    available: false,
    reason,
    score: null,
    outcome: null,
    verdict: null,
    scores: null,
    goals: null,
    exactScore: null,
    evolution: null,
    market: null,
    markets: [],
    ai: [],
    valueBets: [],
    context: { uncertaintyLevel: input.engine?.uncertaintyLevel ?? null, dataQuality: input.dataQuality, reasons: input.engine?.reasons ?? [] },
    lessons: [],
  });
  const m = input.match;
  if (m.status === "cancelled" || m.status === "abandoned")
    return empty(m.status === "cancelled" ? "Rencontre annulée : prédictions sans objet." : "Rencontre interrompue : prédictions sans objet.");
  if (m.status !== "finished") return empty("L'autopsie sera disponible après le résultat officiel.");
  const last = input.versions[input.versions.length - 1];
  if (!last) return empty("Aucune prédiction enregistrée avant le coup d'envoi.");
  const sc = regularScore({
    status: m.status,
    home: m.homeScore,
    away: m.awayScore,
    decidedIn: m.decidedIn,
    regularHome: m.regularHome,
    regularAway: m.regularAway,
    competitionKind: input.match.competitionKind,
  });
  if (sc.home == null || sc.away == null) return empty(sc.reason ?? "Résultat non réglable.");
  const outcome: keyof OneXTwo = sc.home > sc.away ? "home" : sc.home === sc.away ? "draw" : "away";
  const p1x2 = oneXTwo(last.predictions);
  const res: Autopsy = {
    ...empty(""),
    available: true,
    reason: null,
    score: { home: sc.home, away: sc.away, decidedIn: m.decidedIn, finalHome: m.homeScore, finalAway: m.awayScore },
    outcome,
  };

  // Verdict sur le 1X2
  if (p1x2) {
    const fav = SELS.reduce((b, k) => (p1x2[k] > p1x2[b] ? k : b), "home" as keyof OneXTwo);
    const p = p1x2[outcome];
    res.verdict = { probability: p, level: surpriseLevel(p), favorite: { selection: fav, probability: p1x2[fav] }, favoriteHit: p1x2[fav] <= p };
    const closing = input.odds.closing;
    const ll = logLoss(p);
    const llM = closing ? logLoss(closing[outcome]) : null;
    res.scores = {
      logLoss: ll,
      brier: brier(p1x2, outcome),
      marketLogLoss: llM,
      marketBrier: closing ? brier(closing, outcome) : null,
      closerThanMarket: llM == null ? null : ll < llM,
    };
  }

  // Buts attendus par le modèle et score exact
  if (input.engine?.expectedGoals) res.goals = { expected: input.engine.expectedGoals, actual: { home: sc.home, away: sc.away } };
  if (input.engine) {
    const cells = input.engine.scoreMatrix?.cells;
    const inMatrix = cells && sc.home < cells.length && sc.away < (cells[sc.home]?.length ?? 0) ? cells[sc.home][sc.away] : null;
    const rankIdx = input.engine.topScores.findIndex((s) => s.home === sc.home && s.away === sc.away);
    res.exactScore = {
      probability: inMatrix ?? (rankIdx >= 0 ? input.engine.topScores[rankIdx].probability : null),
      rank: rankIdx >= 0 ? rankIdx + 1 : null,
    };
  }

  // Évolution entre le premier et le dernier jeu enregistré
  const first = oneXTwo(input.versions[0].predictions);
  if (first && p1x2) res.evolution = { versions: input.versions.length, first, last: p1x2, towardOutcome: p1x2[outcome] - first[outcome] };

  // Mouvement du marché
  if (input.odds.opening || input.odds.closing) {
    res.market = {
      opening: input.odds.opening,
      closing: input.odds.closing,
      towardOutcome: input.odds.opening && input.odds.closing ? input.odds.closing[outcome] - input.odds.opening[outcome] : null,
    };
  }

  // Tous les marchés du dernier jeu : sélection la plus probable et règlement
  const byMarket = new Map<string, HistoryPrediction[]>();
  for (const pr of last.predictions) byMarket.set(pr.market, [...(byMarket.get(pr.market) ?? []), pr]);
  res.markets = [...byMarket.entries()].map(([market, list]) => {
    const top = list.reduce((b, x) => (x.probability > b.probability ? x : b), list[0]);
    return {
      market,
      label: marketLabel(market),
      selection: top.selection,
      selectionLabel: selectionLabel(market, top.selection),
      probability: top.probability,
      status: top.status,
      closingOdds: top.closingOdds,
    };
  });

  // Agents IA : probabilité donnée à l'issue réelle
  if (input.ai.length) {
    const best = Math.max(...input.ai.map((a) => a.probabilities[outcome]));
    res.ai = input.ai.map((a) => ({ source: a.source, probability: a.probabilities[outcome], closest: a.probabilities[outcome] === best }));
  }
  res.valueBets = input.valueBets.map((v) => ({ label: selectionLabel(v.market, v.selection), firstOdds: v.firstOdds, result: v.result }));

  // Constats factuels
  const lessons: string[] = [];
  if (res.verdict && (res.verdict.level === "surprise" || res.verdict.level === "big_surprise") && input.engine?.uncertaintyLevel === "élevée")
    lessons.push("L'incertitude du moteur était annoncée élevée avant la rencontre.");
  if (input.dataQuality != null && input.dataQuality < 50)
    lessons.push(`Qualité des données limitée au moment de la prédiction (${input.dataQuality}/100).`);
  if (res.market?.towardOutcome != null && Math.abs(res.market.towardOutcome) >= 0.03)
    lessons.push(
      res.market.towardOutcome > 0
        ? `Entre l'ouverture et la clôture, le marché s'est rapproché de l'issue réelle (${pts(res.market.towardOutcome)}).`
        : `Entre l'ouverture et la clôture, le marché s'est éloigné de l'issue réelle (${pts(res.market.towardOutcome)}).`,
    );
  if (res.scores?.closerThanMarket === true)
    lessons.push("Sur cette rencontre, la prédiction était plus proche du résultat que le marché à la clôture.");
  if (res.scores?.closerThanMarket === false)
    lessons.push("Sur cette rencontre, le marché à la clôture était plus proche du résultat que la prédiction.");
  if (res.goals) {
    const xg = res.goals.expected.home + res.goals.expected.away;
    const g = res.goals.actual.home + res.goals.actual.away;
    if (Math.abs(g - xg) >= 2) lessons.push(`Écart important entre les buts attendus par le modèle (${num1(xg)}) et les buts marqués (${g}).`);
  }
  if (m.decidedIn === "extra_time" || m.decidedIn === "penalties")
    lessons.push("Le vainqueur a été désigné après le temps réglementaire : les marchés « fin de match » sont réglés sur le score à 90 minutes.");
  lessons.push("Une seule rencontre ne permet pas de juger un modèle : la mesure fiable est dans le Performance Lab.");
  res.lessons = lessons;
  return res;
}
