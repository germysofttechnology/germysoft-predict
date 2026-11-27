// Entrées des cas de parité value bets (SQL ⇄ TypeScript). Les résultats attendus sont
// produits par src/lib/stats/valueBets.ts : `UPDATE_VECTORS=1 npx vitest run src/lib/stats/valueBets.test.ts`
// régénère supabase/tests/value_vectors.json.
import type { ValueMarket, ValueOddsRow } from "../../src/lib/stats/valueBets";

const t = (h: number) => `2026-11-27T${String(h).padStart(2, "0")}:00:00Z`;
const m = (market: string, selection: string, probability: number, label = `${market} ${selection}`): ValueMarket => ({
  market,
  selection,
  probability,
  label,
});
const o = (market: string, selection: string, bookmaker: string, odds: number, h = 9): ValueOddsRow => ({
  market,
  selection,
  bookmaker,
  odds,
  observed_at: t(h),
});

export const VALUE_CASES: { name: string; minEv: number; markets: ValueMarket[]; odds: ValueOddsRow[] }[] = [
  {
    name: "1X2 : meilleure cote, dernière cote du bookmaker, marché sans marge",
    minEv: 0.03,
    markets: [m("FT_1X2", "home", 0.52), m("FT_1X2", "draw", 0.25), m("FT_1X2", "away", 0.23)],
    odds: [
      o("FT_1X2", "home", "Alpha", 2.3, 8),
      o("FT_1X2", "home", "Alpha", 2.05, 10),
      o("FT_1X2", "draw", "Alpha", 3.5),
      o("FT_1X2", "away", "Alpha", 3.9),
      o("FT_1X2", "home", "Beta", 2.1),
      o("FT_1X2", "draw", "Beta", 3.4),
      o("FT_1X2", "away", "Beta", 4.0),
      o("FT_1X2", "home", "Gamma", 2.1),
    ],
  },
  {
    name: "Plus/moins et les deux marquent ; marché incomplet sans probabilité du marché",
    minEv: 0,
    markets: [m("OU_2.5", "over", 0.61), m("OU_2.5", "under", 0.39), m("BTTS", "yes", 0.58), m("BTTS", "no", 0.42), m("OU_3.5", "over", 0.35)],
    odds: [
      o("OU_2.5", "over", "Alpha", 1.8),
      o("OU_2.5", "under", "Alpha", 2.05),
      o("OU_2.5", "over", "Beta", 1.75),
      o("OU_2.5", "under", "Beta", 2.1),
      o("BTTS", "yes", "Alpha", 1.85),
      o("OU_3.5", "over", "Delta", 3.1),
    ],
  },
  {
    name: "Marchés non pris en charge et cotes invalides ignorés ; seuil d'espérance",
    minEv: 0.05,
    markets: [m("FT_1X2", "home", 0.4), m("FT_1X2", "draw", 0.3), m("FT_1X2", "away", 0.3), m("DNB", "home", 0.57), m("DC", "1X", 0.7)],
    odds: [
      o("FT_1X2", "home", "Alpha", 2.6),
      o("FT_1X2", "draw", "Alpha", 3.6),
      o("FT_1X2", "away", "Alpha", 1.0),
      o("DNB", "home", "Alpha", 2.2),
      o("DC", "1X", "Alpha", 1.6),
      o("FT_1X2", "away", "Beta", 3.4),
    ],
  },
  {
    name: "Égalité de cotes : bookmaker par ordre alphabétique",
    minEv: -1,
    markets: [m("BTTS", "yes", 0.55), m("BTTS", "no", 0.45)],
    odds: [o("BTTS", "yes", "Zeta", 1.9), o("BTTS", "no", "Zeta", 1.95), o("BTTS", "yes", "Beta", 1.9), o("BTTS", "no", "Beta", 2.0)],
  },
];
