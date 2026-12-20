import { type ScoreFacts, type SettlementStatus, settleSelection } from "./settlement";

/** Gain ou perte d'une sélection, arrondi au centime. Aucune espérance n'est présentée comme un gain. */
export interface BetInput {
  market: string;
  selection: string;
  odds: number;
  stake: number;
  facts: ScoreFacts;
}

export interface SettledBet {
  status: SettlementStatus;
  note: string;
  /** Résultat net mesuré : null tant que la sélection n'est pas réglée. */
  net: number | null;
}

const cents = (x: number) => Math.round(x * 100) / 100;

export function settleBet(bet: BetInput): SettledBet {
  const { status, note } = settleSelection(bet.market, bet.selection, bet.facts);
  if (status === "won") return { status, note, net: cents(bet.stake * (bet.odds - 1)) };
  if (status === "lost") return { status, note, net: cents(-bet.stake) };
  if (status === "void") return { status, note, net: 0 };
  return { status, note, net: null };
}

export interface JournalSummary {
  count: number;
  pending: number;
  won: number;
  lost: number;
  void: number;
  /** Somme des mises des sélections gagnées ou perdues (les remboursées sont exclues). */
  stakedSettled: number;
  net: number;
  /** Résultat net rapporté aux mises réglées ; null sans mise réglée. */
  roi: number | null;
}

export function journalSummary(bets: readonly { status: SettlementStatus; stake: number; net: number | null }[]): JournalSummary {
  const out: JournalSummary = { count: bets.length, pending: 0, won: 0, lost: 0, void: 0, stakedSettled: 0, net: 0, roi: null };
  for (const b of bets) {
    if (b.status === "won") out.won += 1;
    else if (b.status === "lost") out.lost += 1;
    else if (b.status === "void") out.void += 1;
    else out.pending += 1;
    if (b.status === "won" || b.status === "lost") out.stakedSettled = cents(out.stakedSettled + b.stake);
    if (b.net != null) out.net = cents(out.net + b.net);
  }
  out.roi = out.stakedSettled > 0 ? out.net / out.stakedSettled : null;
  return out;
}
