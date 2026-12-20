import { useSyncExternalStore } from "react";
import type { JournalEntry, MatchSnapshot, NewJournalEntry } from "@/services/data/journal";

/**
 * Journal de la démonstration : mémoire seule, rien n'est envoyé à Supabase.
 * Aucune entrée n'est pré-remplie : aucun résultat n'est inventé.
 */
let entries: JournalEntry[] = [];

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useDemoJournal(): JournalEntry[] {
  return useSyncExternalStore(
    subscribe,
    () => entries,
    () => entries,
  );
}

/** Ajoute une entrée démo ; la rencontre et son état sont fournis par l'appelant. */
export function addDemoEntry(input: NewJournalEntry, match: MatchSnapshot) {
  entries = [
    {
      id: `demo-bet-${Date.now()}-${entries.length + 1}`,
      matchId: input.matchId,
      market: "FT_1X2",
      selection: input.selection,
      odds: input.odds,
      stake: input.stake,
      note: input.note,
      createdAt: new Date().toISOString(),
      kickoffAt: match.kickoffAt,
      homeName: match.homeName,
      awayName: match.awayName,
      facts: match.facts,
    },
    ...entries,
  ];
  emit();
}

export function removeDemoEntry(id: string) {
  entries = entries.filter((e) => e.id !== id);
  emit();
}
