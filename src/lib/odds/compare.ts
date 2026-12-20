import { bookmakerMargin } from "@/lib/stats/odds";
import type { OddsSnapshot } from "@/types/domain";

export interface BookmakerRow extends OddsSnapshot {
  /** Marge implicite du bookmaker : somme des inverses moins 1. Plus elle est basse, moins le bookmaker prélève. */
  margin: number;
}

export interface BookComparison {
  /** Bookmakers triés par marge croissante (le plus favorable au parieur d'abord). */
  rows: BookmakerRow[];
  /** Meilleure cote disponible pour chaque issue, avec le bookmaker qui la propose. */
  best: { home: BookmakerRow; draw: BookmakerRow; away: BookmakerRow } | null;
}

/** Compare les cotes 1X2 de plusieurs bookmakers pour un même match. Aucune cote n'est inventée. */
export function compareBookmakers(books: readonly OddsSnapshot[]): BookComparison {
  const rows: BookmakerRow[] = books
    .filter((b) => [b.home, b.draw, b.away].every((o) => Number.isFinite(o) && o > 1))
    .map((b) => ({ ...b, margin: bookmakerMargin([b.home, b.draw, b.away]) }))
    .sort((x, y) => x.margin - y.margin || x.bookmaker.localeCompare(y.bookmaker));
  if (rows.length === 0) return { rows, best: null };
  const top = (pick: "home" | "draw" | "away") => rows.reduce((a, b) => (b[pick] > a[pick] ? b : a));
  return { rows, best: { home: top("home"), draw: top("draw"), away: top("away") } };
}
