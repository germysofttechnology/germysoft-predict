/**
 * Sélections combinables : uniquement celles qui se décident par le score
 * final, donc calculables exactement à partir de la matrice des scores du
 * moteur. « Remboursé si nul », handicaps, mi-temps, corners et cartons sont
 * exclus : ils ne se réduisent pas à un événement gagné / perdu sur le score.
 */

export type ScorePredicate = (home: number, away: number) => boolean;

export interface LegSpec {
  matchId: string;
  market: string;
  selection: string;
}

export type MarketFamily = "1X2" | "DC" | "OU" | "BTTS" | "TEAM_GOALS" | "CS";

export const FAMILY_LABELS: Record<MarketFamily, string> = {
  "1X2": "Résultat (1X2)",
  DC: "Double chance",
  OU: "Plus / moins de buts",
  BTTS: "Les deux équipes marquent",
  TEAM_GOALS: "Buts par équipe",
  CS: "Score exact",
};

const LINES = [0.5, 1.5, 2.5, 3.5, 4.5];
const TEAM_LINES = [0.5, 1.5, 2.5];
const fmt = (l: number) => l.toFixed(1).replace(".", ",");
const lineOf = (s: string) => Number(s);

/** Prédicat sur le score final, ou null si la sélection n'est pas combinable. */
export function predicateFor(market: string, selection: string): ScorePredicate | null {
  if (market === "FT_1X2") {
    if (selection === "home") return (h, a) => h > a;
    if (selection === "draw") return (h, a) => h === a;
    if (selection === "away") return (h, a) => h < a;
    return null;
  }
  if (market === "DC") {
    if (selection === "1X") return (h, a) => h >= a;
    if (selection === "X2") return (h, a) => h <= a;
    if (selection === "12") return (h, a) => h !== a;
    return null;
  }
  const ou = /^OU_(\d\.5)$/.exec(market);
  if (ou && LINES.includes(lineOf(ou[1]))) {
    const l = lineOf(ou[1]);
    if (selection === "over") return (h, a) => h + a > l;
    if (selection === "under") return (h, a) => h + a < l;
    return null;
  }
  if (market === "BTTS") {
    if (selection === "yes") return (h, a) => h > 0 && a > 0;
    if (selection === "no") return (h, a) => h === 0 || a === 0;
    return null;
  }
  if (market === "TEAM_GOALS_HOME" || market === "TEAM_GOALS_AWAY") {
    const m = /^(over|under)_(\d\.5)$/.exec(selection);
    if (!m || !TEAM_LINES.includes(lineOf(m[2]))) return null;
    const l = lineOf(m[2]);
    const goals = market === "TEAM_GOALS_HOME" ? (h: number) => h : (_h: number, a: number) => a;
    return m[1] === "over" ? (h, a) => goals(h, a) > l : (h, a) => goals(h, a) < l;
  }
  if (market === "CS") {
    const m = /^(\d{1,2})-(\d{1,2})$/.exec(selection);
    if (!m) return null;
    const sh = Number(m[1]);
    const sa = Number(m[2]);
    return (h, a) => h === sh && a === sa;
  }
  return null;
}

export function legLabel(market: string, selection: string): string {
  if (market === "FT_1X2") return { home: "Victoire domicile", draw: "Match nul", away: "Victoire extérieur" }[selection] ?? selection;
  if (market === "DC") return { "1X": "Domicile ou nul", X2: "Nul ou extérieur", "12": "Domicile ou extérieur" }[selection] ?? selection;
  const ou = /^OU_(\d\.5)$/.exec(market);
  if (ou) return `${selection === "over" ? "Plus" : "Moins"} de ${fmt(lineOf(ou[1]))} buts`;
  if (market === "BTTS") return selection === "yes" ? "Les deux équipes marquent" : "Au moins une équipe ne marque pas";
  if (market === "TEAM_GOALS_HOME" || market === "TEAM_GOALS_AWAY") {
    const m = /^(over|under)_(\d\.5)$/.exec(selection);
    const side = market === "TEAM_GOALS_HOME" ? "Domicile" : "Extérieur";
    if (m) return `${side} ${m[1] === "over" ? "plus" : "moins"} de ${fmt(lineOf(m[2]))} but${lineOf(m[2]) > 1 ? "s" : ""}`;
  }
  if (market === "CS") return `Score exact ${selection}`;
  return `${market} ${selection}`;
}

export function familyOf(market: string): MarketFamily | null {
  if (market === "FT_1X2") return "1X2";
  if (market === "DC") return "DC";
  if (/^OU_\d\.5$/.test(market)) return "OU";
  if (market === "BTTS") return "BTTS";
  if (market === "TEAM_GOALS_HOME" || market === "TEAM_GOALS_AWAY") return "TEAM_GOALS";
  if (market === "CS") return "CS";
  return null;
}

/** Toutes les sélections combinables d'une famille (hors scores exacts, énumérés à part). */
export function selectionsOf(family: MarketFamily): { market: string; selection: string }[] {
  switch (family) {
    case "1X2":
      return ["home", "draw", "away"].map((selection) => ({ market: "FT_1X2", selection }));
    case "DC":
      return ["1X", "X2", "12"].map((selection) => ({ market: "DC", selection }));
    case "OU":
      return LINES.flatMap((l) => ["over", "under"].map((selection) => ({ market: `OU_${l.toFixed(1)}`, selection })));
    case "BTTS":
      return ["yes", "no"].map((selection) => ({ market: "BTTS", selection }));
    case "TEAM_GOALS":
      return ["TEAM_GOALS_HOME", "TEAM_GOALS_AWAY"].flatMap((market) =>
        TEAM_LINES.flatMap((l) => ["over", "under"].map((side) => ({ market, selection: `${side}_${l.toFixed(1)}` }))),
      );
    case "CS": {
      const out: { market: string; selection: string }[] = [];
      for (let h = 0; h <= 4; h++) for (let a = 0; a <= 4; a++) out.push({ market: "CS", selection: `${h}-${a}` });
      return out;
    }
  }
}

export const legKey = (l: LegSpec) => `${l.matchId}|${l.market}|${l.selection}`;
export const quoteKey = (market: string, selection: string) => `${market}|${selection}`;

/** Encodage compact pour une URL : matchId:market:selection séparés par des virgules. */
export function encodeLegs(legs: readonly LegSpec[]): string {
  return legs.map((l) => `${l.matchId}:${l.market}:${l.selection}`).join(",");
}

export function decodeLegs(value: string | null | undefined): LegSpec[] {
  if (!value) return [];
  return value
    .split(",")
    .map((part) => {
      const [matchId, market, selection] = part.split(":");
      return { matchId, market, selection };
    })
    .filter((l) => l.matchId && l.market && l.selection && predicateFor(l.market, l.selection) !== null)
    .slice(0, 12);
}
