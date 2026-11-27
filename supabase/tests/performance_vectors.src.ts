// Jeu de données de parité du règlement et du Performance Lab (SQL ⇄ TypeScript).
// Les résultats attendus sont produits par src/lib/stats/settlement.ts et performance.ts :
// `UPDATE_VECTORS=1 npx vitest run src/lib/stats/performance.test.ts` régénère
// supabase/tests/performance_vectors.json, que supabase/tests/rls.test.mjs compare à la base.
import { hashSeed, mulberry32, samplePoisson } from "../../src/lib/stats/rng";
import { poissonPmf } from "../../src/lib/stats/poisson";
import type { DecidedIn } from "../../src/lib/stats/settlement";

export interface VMatch {
  key: string;
  competition: string;
  kickoffAt: string;
  status: "finished" | "cancelled" | "abandoned";
  home: number | null;
  away: number | null;
  decidedIn: DecidedIn | null;
  regularHome: number | null;
  regularAway: number | null;
}
export interface VSet {
  match: string;
  kind: "engine" | "consensus";
  order: number;
  rows: { market: string; selection: string; probability: number }[];
}
export interface VOdds {
  match: string;
  market: string;
  selection: string;
  bookmaker: string;
  odds: number;
  observedAt: string;
}
export interface VValue {
  match: string;
  market: string;
  selection: string;
  firstOdds: number;
  firstExpectedValue: number;
  firstDetectedAt: string;
  flags: string[];
}

export const COMPETITIONS: Record<string, { name: string; kind: "league" | "cup" }> = {
  "eng-premier-league": { name: "Premier League", kind: "league" },
  "esp-laliga": { name: "LaLiga", kind: "league" },
  "uefa-champions-league": { name: "Ligue des Champions", kind: "cup" },
};

const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const iso = (ms: number) => new Date(ms).toISOString();

/** Probabilités d'un modèle de Poisson indépendant (arrondies comme en base : 5 décimales). */
function marketsFor(lh: number, la: number) {
  const ph = Array.from({ length: 11 }, (_, k) => poissonPmf(k, lh));
  const pa = Array.from({ length: 11 }, (_, k) => poissonPmf(k, la));
  let home = 0;
  let draw = 0;
  let away = 0;
  const tot: number[] = Array(21).fill(0);
  let btts = 0;
  for (let i = 0; i <= 10; i++)
    for (let j = 0; j <= 10; j++) {
      const p = ph[i] * pa[j];
      if (i > j) home += p;
      else if (i === j) draw += p;
      else away += p;
      tot[i + j] += p;
      if (i > 0 && j > 0) btts += p;
    }
  const s = home + draw + away;
  const under = (line: number) => tot.slice(0, Math.floor(line) + 1).reduce((a, b) => a + b, 0) / s;
  return { home: home / s, draw: draw / s, away: away / s, under, btts: btts / s };
}

function build() {
  const rng = mulberry32(hashSeed("gs-phase9-vectors"));
  const comps = Object.keys(COMPETITIONS);
  const matches: VMatch[] = [];
  const sets: VSet[] = [];
  const odds: VOdds[] = [];
  const values: VValue[] = [];
  let order = 0;
  const start = Date.UTC(2026, 0, 5, 19, 0); // lundi 5 janvier 2026
  for (let i = 0; i < 42; i++) {
    const competition = comps[i % 3];
    const kickoff = start + Math.floor(i / 3) * 4 * 86_400_000 + (i % 3) * 3_600_000;
    const lh = 0.8 + rng() * 1.4;
    const la = 0.6 + rng() * 1.2;
    let home: number | null = samplePoisson(rng, lh * (0.85 + rng() * 0.3));
    let away: number | null = samplePoisson(rng, la * (0.85 + rng() * 0.3));
    let status: VMatch["status"] = "finished";
    let decidedIn: DecidedIn | null = competition === "uefa-champions-league" ? "regular" : i % 4 === 0 ? null : "regular";
    let regularHome: number | null = i % 5 === 0 ? home : null;
    let regularAway: number | null = i % 5 === 0 ? away : null;
    // Cas particuliers
    if (i === 2) [decidedIn, regularHome, regularAway, home, away] = ["extra_time", 1, 1, 2, 1]; // réglé sur 1-1
    if (i === 5) [decidedIn, regularHome, regularAway, home, away] = ["penalties", null, null, 2, 2]; // non réglable
    if (i === 8) [decidedIn, regularHome, regularAway] = [null, null, null]; // coupe sans précision : non réglable
    if (i === 10) [status, home, away] = ["cancelled", null, null];
    if (i === 13) [status, home, away] = ["abandoned", 1, 0];
    if (i === 16) [home, away, decidedIn] = [1, 1, "regular"]; // nul : DNB remboursé
    if (i === 19) [home, away, decidedIn, regularHome, regularAway] = [null, null, "regular", null, null]; // score absent
    const key = `m${String(i).padStart(2, "0")}`;
    matches.push({ key, competition, kickoffAt: iso(kickoff), status, home, away, decidedIn, regularHome, regularAway });

    // Jeux de prédictions du moteur (un ou deux, le dernier fait foi)
    const versions = i % 6 === 1 ? 2 : 1;
    for (let v = 0; v < versions; v++) {
      const k = v === 0 && versions === 2 ? 0.8 : 1;
      const mk = marketsFor(lh * k, la);
      const dnbH = mk.home / (mk.home + mk.away);
      const rows = [
        { market: "FT_1X2", selection: "home", probability: r5(mk.home) },
        { market: "FT_1X2", selection: "draw", probability: r5(mk.draw) },
        { market: "FT_1X2", selection: "away", probability: r5(mk.away) },
        { market: "DNB", selection: "home", probability: r5(dnbH) },
        { market: "DNB", selection: "away", probability: r5(1 - dnbH) },
        ...[1.5, 2.5, 3.5].flatMap((l) => [
          { market: `OU_${l.toFixed(1)}`, selection: "over", probability: r5(1 - mk.under(l)) },
          { market: `OU_${l.toFixed(1)}`, selection: "under", probability: r5(mk.under(l)) },
        ]),
        { market: "BTTS", selection: "yes", probability: r5(mk.btts) },
        { market: "BTTS", selection: "no", probability: r5(1 - mk.btts) },
      ];
      // Jeu incomplet (une issue manquante) : exclu de l'évaluation
      sets.push({
        match: key,
        kind: "engine",
        order: order++,
        rows: i === 22 ? rows.filter((r) => !(r.market === "FT_1X2" && r.selection === "draw")) : rows,
      });
    }
    // Consensus sur une rencontre sur deux
    if (i % 2 === 0) {
      const mk = marketsFor(lh * (0.9 + rng() * 0.2), la * (0.9 + rng() * 0.2));
      sets.push({
        match: key,
        kind: "consensus",
        order: order++,
        rows: [
          { market: "FT_1X2", selection: "home", probability: r5(mk.home) },
          { market: "FT_1X2", selection: "draw", probability: r5(mk.draw) },
          { market: "FT_1X2", selection: "away", probability: r5(mk.away) },
          { market: "OU_2.5", selection: "over", probability: r5(1 - mk.under(2.5)) },
          { market: "OU_2.5", selection: "under", probability: r5(mk.under(2.5)) },
          { market: "BTTS", selection: "yes", probability: r5(mk.btts) },
          { market: "BTTS", selection: "no", probability: r5(1 - mk.btts) },
        ],
      });
    }

    // Cotes : 1 à 3 bookmakers, ouverture puis clôture, une cote après le coup d'envoi (ignorée)
    if (i % 7 !== 3) {
      const truth = marketsFor(lh, la);
      const books = ["Alpha", "Beta", "Gamma"].slice(0, 1 + (i % 3));
      for (const [b, book] of books.entries()) {
        for (const [h, drift] of [
          [30, 0.06],
          [2, 0.02],
        ] as const) {
          const noise = () => 1 + (rng() - 0.5) * drift;
          const q = (p: number) => Math.round((1 / (p * 1.06 * noise())) * 100) / 100;
          const at = iso(kickoff - h * 3_600_000 - b * 60_000);
          odds.push({ match: key, market: "FT_1X2", selection: "home", bookmaker: book, odds: q(truth.home), observedAt: at });
          odds.push({ match: key, market: "FT_1X2", selection: "draw", bookmaker: book, odds: q(truth.draw), observedAt: at });
          if (!(book === "Gamma" && h === 2))
            odds.push({ match: key, market: "FT_1X2", selection: "away", bookmaker: book, odds: q(truth.away), observedAt: at });
          odds.push({ match: key, market: "OU_2.5", selection: "over", bookmaker: book, odds: q(1 - truth.under(2.5)), observedAt: at });
          if (book !== "Beta")
            odds.push({ match: key, market: "OU_2.5", selection: "under", bookmaker: book, odds: q(truth.under(2.5)), observedAt: at });
        }
        odds.push({ match: key, market: "FT_1X2", selection: "home", bookmaker: book, odds: 9.99, observedAt: iso(kickoff + 600_000) });
      }
      // Value bets : première détection (parfois deux signaux pour la même sélection)
      if (i % 3 !== 1) {
        const sel = (["home", "draw", "away"] as const)[i % 3];
        const p = truth[sel];
        const firstOdds = Math.round((1 / p) * (1.04 + rng() * 0.1) * 100) / 100;
        const det = kickoff - 26 * 3_600_000;
        values.push({
          match: key,
          market: "FT_1X2",
          selection: sel,
          firstOdds,
          firstExpectedValue: p * firstOdds - 1,
          firstDetectedAt: iso(det),
          flags: i % 4 === 0 ? ["edge"] : [],
        });
        if (i % 5 === 0)
          values.push({
            match: key,
            market: "FT_1X2",
            selection: sel,
            firstOdds: firstOdds + 0.2,
            firstExpectedValue: p * (firstOdds + 0.2) - 1,
            firstDetectedAt: iso(det + 7_200_000),
            flags: [],
          });
      }
    }
  }
  return { matches, sets, odds, values };
}

export const PERF_DATASET = build();

/** Cas unitaires du règlement. */
export const SELECTION_CASES: { market: string; selection: string; home: number | null; away: number | null }[] = [
  ...["home", "draw", "away"].flatMap((s) =>
    [
      [2, 1],
      [1, 1],
      [0, 3],
    ].map(([h, a]) => ({ market: "FT_1X2", selection: s, home: h, away: a })),
  ),
  ...["home", "away"].flatMap((s) =>
    [
      [2, 0],
      [2, 2],
      [1, 2],
    ].map(([h, a]) => ({ market: "DNB", selection: s, home: h, away: a })),
  ),
  ...["1X", "X2", "12"].flatMap((s) =>
    [
      [1, 0],
      [0, 0],
      [0, 1],
    ].map(([h, a]) => ({ market: "DC", selection: s, home: h, away: a })),
  ),
  ...["yes", "no"].flatMap((s) =>
    [
      [1, 1],
      [2, 0],
      [0, 0],
    ].map(([h, a]) => ({ market: "BTTS", selection: s, home: h, away: a })),
  ),
  ...["OU_0.5", "OU_2.5", "OU_4.5"].flatMap((m) =>
    ["over", "under"].flatMap((s) =>
      [
        [0, 0],
        [2, 1],
        [3, 2],
      ].map(([h, a]) => ({ market: m, selection: s, home: h, away: a })),
    ),
  ),
  { market: "FT_1X2", selection: "home", home: null, away: 1 },
  { market: "CS", selection: "1-0", home: 1, away: 0 },
  { market: "OU_2.5", selection: "exact", home: 1, away: 1 },
];

export const REGULAR_CASES: {
  status: string;
  home: number | null;
  away: number | null;
  decidedIn: DecidedIn | null;
  regularHome: number | null;
  regularAway: number | null;
  competitionKind: string;
}[] = [
  { status: "finished", home: 2, away: 1, decidedIn: "regular", regularHome: null, regularAway: null, competitionKind: "cup" },
  { status: "finished", home: 2, away: 1, decidedIn: null, regularHome: null, regularAway: null, competitionKind: "league" },
  { status: "finished", home: 2, away: 1, decidedIn: null, regularHome: null, regularAway: null, competitionKind: "cup" },
  { status: "finished", home: 3, away: 2, decidedIn: "extra_time", regularHome: 2, regularAway: 2, competitionKind: "cup" },
  { status: "finished", home: 1, away: 1, decidedIn: "penalties", regularHome: null, regularAway: null, competitionKind: "international" },
  { status: "finished", home: null, away: null, decidedIn: "regular", regularHome: null, regularAway: null, competitionKind: "league" },
  { status: "live", home: 1, away: 0, decidedIn: null, regularHome: null, regularAway: null, competitionKind: "league" },
  { status: "finished", home: 4, away: 1, decidedIn: null, regularHome: 4, regularAway: 1, competitionKind: "cup" },
];
