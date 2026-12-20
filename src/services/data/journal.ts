import type { ScoreFacts } from "@/lib/stats/settlement";

/** Une sélection du journal, avec les faits du match nécessaires à son règlement. */
export interface JournalEntry {
  id: string;
  matchId: string;
  market: string;
  selection: string;
  odds: number;
  stake: number;
  note: string | null;
  createdAt: string;
  kickoffAt: string;
  homeName: string;
  awayName: string;
  facts: ScoreFacts;
}

/** État d'une rencontre au moment de la saisie (utilisé par la démonstration). */
export interface MatchSnapshot {
  homeName: string;
  awayName: string;
  kickoffAt: string;
  facts: ScoreFacts;
}

export interface NewJournalEntry {
  matchId: string;
  selection: "home" | "draw" | "away";
  odds: number;
  stake: number;
  note: string | null;
}

/** Ligne renvoyée par public.get_bet_journal(). */
export interface JournalRow {
  id: string;
  match_id: string;
  market: string;
  selection: string;
  odds: number | string;
  stake: number | string;
  note: string | null;
  created_at: string;
  kickoff_at: string;
  status: string;
  home_name: string;
  away_name: string;
  home_score: number | null;
  away_score: number | null;
  decided_in: string | null;
  regular_home_score: number | null;
  regular_away_score: number | null;
  competition_kind: string | null;
}

export function entryFromRow(r: JournalRow): JournalEntry {
  return {
    id: r.id,
    matchId: r.match_id,
    market: r.market,
    selection: r.selection,
    odds: Number(r.odds),
    stake: Number(r.stake),
    note: r.note,
    createdAt: r.created_at,
    kickoffAt: r.kickoff_at,
    homeName: r.home_name,
    awayName: r.away_name,
    facts: {
      status: r.status,
      home: r.home_score,
      away: r.away_score,
      decidedIn: (r.decided_in as ScoreFacts["decidedIn"]) ?? null,
      regularHome: r.regular_home_score,
      regularAway: r.regular_away_score,
      competitionKind: r.competition_kind ?? "league",
    },
  };
}

/** Contrôle la saisie avant envoi. Les mêmes bornes sont imposées en base. */
export function validateNewEntry(e: NewJournalEntry): string | null {
  if (!e.matchId) return "Choisissez une rencontre.";
  if (!["home", "draw", "away"].includes(e.selection)) return "Choisissez une issue : 1, X ou 2.";
  if (!Number.isFinite(e.odds) || e.odds <= 1 || e.odds > 1000) return "La cote doit être supérieure à 1.";
  if (!Number.isFinite(e.stake) || e.stake <= 0 || e.stake > 1_000_000) return "La mise doit être strictement positive.";
  if (e.note && e.note.length > 240) return "La note ne dépasse pas 240 caractères.";
  return null;
}
