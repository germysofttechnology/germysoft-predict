/**
 * Détection des value bets — copie exacte de private.value_candidates (SQL, qui fait foi),
 * utilisée par la démonstration. Parité vérifiée sur supabase/tests/value_vectors.json.
 *
 *  - dernière cote de chaque bookmaker pour chaque sélection ;
 *  - meilleure cote (à égalité : nom du bookmaker par ordre alphabétique) ;
 *  - probabilité du marché sans marge : moyenne sur les bookmakers qui cotent toutes les issues ;
 *  - espérance = probabilité du modèle × meilleure cote − 1.
 *
 * Une espérance positive n'est pas un gain : elle n'existe que si le modèle est juste.
 */

export interface ValueMarket {
  market: string;
  selection: string;
  label?: string;
  probability: number;
}

export interface ValueOddsRow {
  market: string;
  selection: string;
  bookmaker: string;
  odds: number;
  observed_at?: string | null;
}

export interface ValueCandidate {
  market: string;
  selection: string;
  label: string;
  bookmaker: string;
  odds: number;
  modelProbability: number;
  marketProbability: number | null;
  expectedValue: number;
}

export interface AlertSettings {
  valueMinEv: number;
  valueMaxEdge: number;
  valueMinDataQuality: number;
  valueNotifyMinEv: number;
  oddsMovePoints: number;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  valueMinEv: 0.03,
  valueMaxEdge: 0.15,
  valueMinDataQuality: 40,
  valueNotifyMinEv: 0.05,
  oddsMovePoints: 0.05,
};

export type ValueFlag = "edge" | "quality" | "uncertainty";

export const VALUE_FLAG_LABELS: Record<ValueFlag, { short: string; long: string }> = {
  edge: {
    short: "Écart inhabituel",
    long: "Le moteur s'écarte nettement du marché : c'est plus souvent le signe d'une information manquante au modèle que d'une vraie opportunité.",
  },
  quality: { short: "Données incomplètes", long: "Qualité des données de la rencontre sous le seuil fixé par l'administrateur." },
  uncertainty: { short: "Incertitude élevée", long: "Le moteur juge sa propre estimation très incertaine pour cette rencontre." },
};

const SELECTIONS: Record<string, string[]> = { FT_1X2: ["home", "draw", "away"], BTTS: ["yes", "no"] };
const selectionsOf = (market: string): string[] | null => SELECTIONS[market] ?? (/^OU_[0-4]\.5$/.test(market) ? ["over", "under"] : null);
const time = (s: string | null | undefined) => (s ? Date.parse(s) : Number.NEGATIVE_INFINITY);

export function valueCandidates(markets: readonly ValueMarket[], odds: readonly ValueOddsRow[], minEv: number): ValueCandidate[] {
  // Dernière cote par (bookmaker, marché, sélection)
  const latest = new Map<string, ValueOddsRow>();
  for (const r of odds) {
    const sels = selectionsOf(r.market);
    if (!sels || !sels.includes(r.selection) || !(Number(r.odds) > 1)) continue;
    const k = `${r.bookmaker}|${r.market}|${r.selection}`;
    const prev = latest.get(k);
    if (!prev || time(r.observed_at) > time(prev.observed_at)) latest.set(k, r);
  }
  const byMarket = new Map<string, ValueOddsRow[]>();
  for (const r of latest.values()) byMarket.set(r.market, [...(byMarket.get(r.market) ?? []), r]);

  const fair = new Map<string, number>();
  const best = new Map<string, { bookmaker: string; odds: number }>();
  for (const [market, rows] of byMarket) {
    const sels = selectionsOf(market)!;
    const books = new Map<string, Map<string, number>>();
    for (const r of rows) books.set(r.bookmaker, (books.get(r.bookmaker) ?? new Map()).set(r.selection, Number(r.odds)));
    const sums = new Map<string, number>();
    let complete = 0;
    for (const quotes of books.values()) {
      if (!sels.every((s) => quotes.has(s))) continue;
      const total = sels.reduce((t, s) => t + 1 / quotes.get(s)!, 0);
      sels.forEach((s) => sums.set(s, (sums.get(s) ?? 0) + 1 / quotes.get(s)! / total));
      complete++;
    }
    if (complete) sels.forEach((s) => fair.set(`${market}|${s}`, sums.get(s)! / complete));
    for (const r of rows) {
      const k = `${market}|${r.selection}`;
      const b = best.get(k);
      if (!b || Number(r.odds) > b.odds || (Number(r.odds) === b.odds && r.bookmaker < b.bookmaker))
        best.set(k, { bookmaker: r.bookmaker, odds: Number(r.odds) });
    }
  }

  const out: ValueCandidate[] = [];
  for (const m of markets) {
    const b = best.get(`${m.market}|${m.selection}`);
    if (!b || !(m.probability > 0 && m.probability < 1)) continue;
    const ev = m.probability * b.odds - 1;
    if (ev < minEv) continue;
    out.push({
      market: m.market,
      selection: m.selection,
      label: m.label ?? "",
      bookmaker: b.bookmaker,
      odds: b.odds,
      modelProbability: m.probability,
      marketProbability: fair.get(`${m.market}|${m.selection}`) ?? null,
      expectedValue: ev,
    });
  }
  return out.sort(
    (a, b) =>
      b.expectedValue - a.expectedValue ||
      (a.market < b.market ? -1 : a.market > b.market ? 1 : 0) ||
      (a.selection < b.selection ? -1 : a.selection > b.selection ? 1 : 0),
  );
}

export function valueFlags(
  c: Pick<ValueCandidate, "modelProbability" | "marketProbability">,
  dataQuality: number | null,
  uncertainty: string | null,
  s: AlertSettings = DEFAULT_ALERT_SETTINGS,
): ValueFlag[] {
  const flags: ValueFlag[] = [];
  if (c.marketProbability != null && c.modelProbability - c.marketProbability > s.valueMaxEdge) flags.push("edge");
  if (dataQuality == null || dataQuality < s.valueMinDataQuality) flags.push("quality");
  if (uncertainty === "élevée") flags.push("uncertainty");
  return flags;
}

export function parseAlertSettings(v: unknown): AlertSettings {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const num = (k: keyof AlertSettings) => (typeof o[k] === "number" && Number.isFinite(o[k]) ? (o[k] as number) : DEFAULT_ALERT_SETTINGS[k]);
  return {
    valueMinEv: num("valueMinEv"),
    valueMaxEdge: num("valueMaxEdge"),
    valueMinDataQuality: num("valueMinDataQuality"),
    valueNotifyMinEv: num("valueNotifyMinEv"),
    oddsMovePoints: num("oddsMovePoints"),
  };
}
