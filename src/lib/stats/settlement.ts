/**
 * Règlement des marchés « fin de match » — copie exacte de la base
 * (private.regular_score, private.selection_won, private.market_selections,
 * private.closing_line ; migration history_performance), utilisée par la démo.
 * Parité vérifiée sur supabase/tests/performance_vectors.json.
 */

export type DecidedIn = "regular" | "extra_time" | "penalties";
export type CompetitionKind = "league" | "cup" | "international";
export type SettlementStatus = "won" | "lost" | "void" | "unsettled";

export interface ScoreFacts {
  status: string;
  home: number | null;
  away: number | null;
  decidedIn: DecidedIn | null;
  regularHome: number | null;
  regularAway: number | null;
  competitionKind: CompetitionKind | string;
}

export interface RegularScore {
  home: number | null;
  away: number | null;
  reason: string | null;
}

/**
 * Score retenu pour régler les marchés « fin de match » : le score du temps
 * réglementaire fourni par la source ; sinon le score final si le match s'est
 * terminé dans le temps réglementaire (ou en championnat) ; sinon rien, avec le motif.
 */
export function regularScore(f: ScoreFacts): RegularScore {
  const ok =
    f.status === "finished" &&
    ((f.regularHome != null && f.regularAway != null) ||
      (f.home != null && f.away != null && (f.decidedIn === "regular" || (f.decidedIn == null && f.competitionKind === "league"))));
  if (ok) return { home: f.regularHome ?? f.home, away: f.regularAway ?? f.away, reason: null };
  let reason: string;
  if (f.status !== "finished") reason = "Rencontre non terminée.";
  else if (f.home == null || f.away == null) reason = "Score final non transmis par la source.";
  else if (f.decidedIn === "extra_time" || f.decidedIn === "penalties")
    reason = "Score du temps réglementaire non transmis par la source (match décidé après prolongation).";
  else reason = "Fin du match dans le temps réglementaire non confirmée par la source pour cette compétition à élimination directe possible.";
  return { home: null, away: null, reason };
}

const OU = /^OU_(\d+\.5)$/;

/** Sélection gagnante ? null : marché remboursé (nul en « remboursé si nul ») ou non réglable. */
export function selectionWon(market: string, selection: string, home: number | null, away: number | null): boolean | null {
  if (home == null || away == null) return null;
  switch (market) {
    case "FT_1X2":
      return selection === "home" ? home > away : selection === "draw" ? home === away : selection === "away" ? home < away : null;
    case "DNB":
      if (home === away) return null;
      return selection === "home" ? home > away : selection === "away" ? home < away : null;
    case "DC":
      return selection === "1X" ? home >= away : selection === "X2" ? home <= away : selection === "12" ? home !== away : null;
    case "BTTS":
      return selection === "yes" ? home > 0 && away > 0 : selection === "no" ? !(home > 0 && away > 0) : null;
  }
  const m = OU.exec(market);
  if (m) {
    const line = Number(m[1]);
    return selection === "over" ? home + away > line : selection === "under" ? home + away < line : null;
  }
  return null;
}

/** Issues formant une partition du marché (évaluation probabiliste). */
export function marketSelections(market: string): string[] | null {
  if (market === "FT_1X2") return ["home", "draw", "away"];
  if (market === "DNB") return ["home", "away"];
  if (market === "BTTS") return ["yes", "no"];
  if (OU.test(market)) return ["over", "under"];
  return null;
}

export interface SettledSelection {
  status: SettlementStatus;
  note: string;
}

/** Règlement d'une sélection (même ordre de décision que private.settle_match). */
export function settleSelection(market: string, selection: string, facts: ScoreFacts): SettledSelection {
  if (facts.status === "cancelled") return { status: "void", note: "Rencontre annulée : sans objet." };
  if (facts.status === "abandoned") return { status: "void", note: "Rencontre interrompue : sans objet." };
  const sc = regularScore(facts);
  if (sc.home == null || sc.away == null) return { status: "unsettled", note: sc.reason ?? "" };
  const suffix =
    facts.decidedIn === "extra_time"
      ? " (vainqueur désigné en prolongation)"
      : facts.decidedIn === "penalties"
        ? " (vainqueur désigné aux tirs au but)"
        : "";
  const note = `Réglée sur le score du temps réglementaire : ${sc.home}-${sc.away}${suffix}.`;
  const won = selectionWon(market, selection, sc.home, sc.away);
  if (won === true) return { status: "won", note };
  if (won === false) return { status: "lost", note };
  if (market === "DNB" && sc.home === sc.away) return { status: "void", note: "Match nul : remboursé (marché « remboursé si nul »)." };
  return { status: "unsettled", note: "Marché non réglable automatiquement." };
}

export interface OddsObservation {
  market: string;
  selection: string;
  bookmaker: string;
  odds: number;
  observedAt: string;
  /** Ordre d'insertion (départage les observations simultanées, comme l'identifiant en base). */
  seq?: number;
}

export interface ClosingQuote {
  odds: number;
  marketProbability: number | null;
}

/**
 * Ligne de clôture : dernière cote de chaque bookmaker avant le coup d'envoi,
 * meilleure cote par issue, probabilité sans marge moyennée sur les bookmakers complets.
 */
export function closingLine(observations: readonly OddsObservation[], kickoffAt: string): Map<string, ClosingQuote> {
  const kickoff = Date.parse(kickoffAt);
  const latest = new Map<string, OddsObservation>();
  for (const o of observations) {
    if (Date.parse(o.observedAt) >= kickoff) continue;
    const k = `${o.market}|${o.selection}|${o.bookmaker}`;
    const cur = latest.get(k);
    const later = !cur || Date.parse(o.observedAt) > Date.parse(cur.observedAt) || (o.observedAt === cur.observedAt && (o.seq ?? 0) > (cur.seq ?? 0));
    if (later) latest.set(k, o);
  }
  const rows = [...latest.values()];
  // Bookmakers complets par marché
  const byBook = new Map<string, OddsObservation[]>();
  for (const r of rows) {
    const sels = marketSelections(r.market);
    if (!sels || !sels.includes(r.selection)) continue;
    const k = `${r.market}|${r.bookmaker}`;
    byBook.set(k, [...(byBook.get(k) ?? []), r]);
  }
  const fairSum = new Map<string, { sum: number; n: number }>();
  for (const list of byBook.values()) {
    const sels = marketSelections(list[0].market)!;
    if (list.length !== sels.length) continue;
    const total = list.reduce((s, r) => s + 1 / r.odds, 0);
    for (const r of list) {
      const k = `${r.market}|${r.selection}`;
      const cur = fairSum.get(k) ?? { sum: 0, n: 0 };
      fairSum.set(k, { sum: cur.sum + 1 / r.odds / total, n: cur.n + 1 });
    }
  }
  const out = new Map<string, ClosingQuote>();
  for (const r of rows) {
    const k = `${r.market}|${r.selection}`;
    const cur = out.get(k);
    const fair = fairSum.get(k);
    const odds = Math.max(cur?.odds ?? 0, r.odds);
    out.set(k, { odds, marketProbability: fair ? fair.sum / fair.n : null });
  }
  return out;
}

/**
 * Arrondi décimal identique à PostgreSQL : conversion double → numeric sur 15
 * chiffres significatifs, puis arrondi « au plus proche, moitié vers le haut ».
 */
export function roundLikePostgres(x: number, digits: number): number {
  const y = Number(x.toPrecision(15));
  const s = String(y);
  if (s.includes("e")) return Math.round(y * 10 ** digits) / 10 ** digits;
  const scaled = Math.round(Math.abs(Number(`${Math.abs(y)}e${digits}`)));
  return Math.sign(y) * Number(`${scaled}e-${digits}`);
}

const LINE = (m: string) => m.slice(3).replace(".", ",");

/** Libellé d'une sélection (identique aux libellés du moteur). */
export function selectionLabel(market: string, selection: string): string {
  if (market === "FT_1X2") return selection === "home" ? "Victoire domicile" : selection === "draw" ? "Match nul" : "Victoire extérieur";
  if (market === "DNB") return selection === "home" ? "Domicile (remboursé si nul)" : "Extérieur (remboursé si nul)";
  if (market === "DC") return selection === "1X" ? "Domicile ou nul" : selection === "X2" ? "Nul ou extérieur" : "Domicile ou extérieur";
  if (market === "BTTS") return selection === "yes" ? "Les deux équipes marquent" : "Au moins une équipe ne marque pas";
  if (OU.test(market)) return `${selection === "over" ? "Plus" : "Moins"} de ${LINE(market)} buts`;
  return `${market} ${selection}`;
}

/** Libellé d'un marché. */
export function marketLabel(market: string): string {
  if (market === "FT_1X2") return "Résultat 1X2";
  if (market === "DNB") return "Remboursé si nul";
  if (market === "DC") return "Double chance";
  if (market === "BTTS") return "Les deux équipes marquent";
  if (OU.test(market)) return `Plus/moins ${LINE(market)} buts`;
  return market;
}
