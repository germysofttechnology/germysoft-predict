/**
 * Modèle d'une rencontre pour les combinaisons : matrice des scores publiée
 * par le moteur et cotes observées. Les scores au-delà de la matrice
 * affichée (masse « other », en général < 0,5 %) sont répartis
 * proportionnellement : les probabilités sont calculées sur la partie connue,
 * renormalisée.
 */
import { predicateFor, quoteKey, type ScorePredicate } from "./selections.ts";

export interface Quote {
  /** Meilleure cote observée (dernière cote de chaque bookmaker) */
  best: number;
  bookmaker: string;
  /** Probabilité sans marge, moyenne des bookmakers qui cotent toutes les issues du marché */
  fair: number | null;
}

export interface MatchModel {
  matchId: string;
  kickoff: string;
  status: string;
  home: string;
  away: string;
  competition: string;
  /** Cellules [buts domicile][buts extérieur], renormalisées sur la partie connue */
  cells: number[][];
  /** Masse hors matrice, répartie proportionnellement */
  other: number;
  expectedGoals: { home: number; away: number } | null;
  uncertainty: string | null;
  dataQuality: number | null;
  engineVersion: string | null;
  quotes: Record<string, Quote>;
}

export interface OddsRow {
  market: string;
  selection: string;
  bookmaker: string;
  odds: number;
  observed_at?: string;
}

export interface ModelSource {
  matchId: string;
  kickoff: string;
  status: string;
  home: string;
  away: string;
  competition: string;
  dataQuality?: number | null;
  engine: {
    status: string;
    engineVersion?: string | null;
    uncertainty?: string | null;
    expectedGoals?: { home: number; away: number } | null;
    scoreMatrix?: { cells?: unknown; other?: unknown } | null;
  } | null;
  oddsRows?: readonly OddsRow[];
}

const MARKET_SELECTIONS: Record<string, string[]> = {
  FT_1X2: ["home", "draw", "away"],
  BTTS: ["yes", "no"],
  DC: ["1X", "X2", "12"],
};
const selectionsForMarket = (market: string) => MARKET_SELECTIONS[market] ?? (/^OU_\d\.5$/.test(market) ? ["over", "under"] : null);

/** Dernière cote par bookmaker → meilleure cote et probabilité sans marge par sélection. */
export function buildQuotes(rows: readonly OddsRow[]): Record<string, Quote> {
  const latest = new Map<string, OddsRow>();
  for (const r of rows) {
    if (!(Number(r.odds) > 1) || !predicateFor(r.market, r.selection)) continue;
    const k = `${r.bookmaker}|${r.market}|${r.selection}`;
    const prev = latest.get(k);
    if (!prev || String(r.observed_at ?? "") > String(prev.observed_at ?? "")) latest.set(k, r);
  }
  const out: Record<string, Quote> = {};
  const byMarket = new Map<string, OddsRow[]>();
  for (const r of latest.values()) {
    const list = byMarket.get(r.market) ?? [];
    list.push(r);
    byMarket.set(r.market, list);
  }
  for (const [market, list] of byMarket) {
    const sels = selectionsForMarket(market);
    // Probabilités sans marge : seulement les bookmakers qui cotent toutes les issues (sauf double chance, non exclusive)
    const fairSums = new Map<string, number>();
    let complete = 0;
    if (sels && market !== "DC") {
      const books = new Map<string, Map<string, number>>();
      for (const r of list) {
        const m = books.get(r.bookmaker) ?? new Map<string, number>();
        m.set(r.selection, Number(r.odds));
        books.set(r.bookmaker, m);
      }
      for (const m of books.values()) {
        if (!sels.every((s) => m.has(s))) continue;
        const inv = sels.map((s) => 1 / m.get(s)!);
        const total = inv.reduce((a, b) => a + b, 0);
        sels.forEach((s, i) => fairSums.set(s, (fairSums.get(s) ?? 0) + inv[i] / total));
        complete++;
      }
    }
    for (const r of list) {
      const k = quoteKey(market, r.selection);
      const q = out[k];
      if (!q || Number(r.odds) > q.best || (Number(r.odds) === q.best && r.bookmaker < q.bookmaker)) {
        out[k] = { best: Number(r.odds), bookmaker: r.bookmaker, fair: complete ? fairSums.get(r.selection)! / complete : null };
      }
    }
  }
  return out;
}

/** Modèle d'une rencontre, ou null si le moteur n'a pas publié de matrice exploitable. */
export function buildModel(src: ModelSource): MatchModel | null {
  const e = src.engine;
  if (!e || e.status !== "published" || !e.scoreMatrix) return null;
  const raw = e.scoreMatrix.cells;
  if (!Array.isArray(raw) || raw.length < 4) return null;
  const cells = raw.map((row) => (Array.isArray(row) ? row.map((v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0)) : []));
  const inside = cells.reduce((s, row) => s + row.reduce((a, b) => a + b, 0), 0);
  if (!(inside > 0.9) || inside > 1.0001) return null;
  return {
    matchId: src.matchId,
    kickoff: src.kickoff,
    status: src.status,
    home: src.home,
    away: src.away,
    competition: src.competition,
    cells: cells.map((row) => row.map((v) => v / inside)),
    other: Math.max(0, 1 - inside),
    expectedGoals: e.expectedGoals ?? null,
    uncertainty: e.uncertainty ?? null,
    dataQuality: src.dataQuality ?? null,
    engineVersion: e.engineVersion ?? null,
    quotes: buildQuotes(src.oddsRows ?? []),
  };
}

/** Probabilité que toutes les conditions soient réunies (même rencontre : corrélation exacte). */
export function jointProbability(cells: readonly number[][], predicates: readonly ScorePredicate[]): number {
  let p = 0;
  for (let h = 0; h < cells.length; h++) {
    const row = cells[h];
    for (let a = 0; a < row.length; a++) {
      if (predicates.every((f) => f(h, a))) p += row[a];
    }
  }
  return p;
}

/** Buts attendus d'une matrice (affichage des scénarios). */
export function expectedGoalsOf(cells: readonly number[][]): { home: number; away: number } {
  let home = 0;
  let away = 0;
  cells.forEach((row, h) => row.forEach((p, a) => ((home += h * p), (away += a * p))));
  return { home, away };
}

/**
 * Scénario hypothétique par inclinaison exponentielle : M'(h, a) ∝ M(h, a) · fʰ · gᵃ.
 * Pour des buts suivant une loi de Poisson, cela revient à multiplier les buts
 * attendus par f (domicile) et g (extérieur), en gardant la forme calibrée de la matrice.
 */
export function tiltMatrix(cells: readonly number[][], homeFactor: number, awayFactor: number): number[][] {
  const f = Math.min(2, Math.max(0.25, homeFactor));
  const g = Math.min(2, Math.max(0.25, awayFactor));
  const tilted = cells.map((row, h) => row.map((p, a) => p * f ** h * g ** a));
  const total = tilted.reduce((s, row) => s + row.reduce((x, y) => x + y, 0), 0);
  return tilted.map((row) => row.map((p) => p / total));
}
