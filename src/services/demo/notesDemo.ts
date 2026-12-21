import { useSyncExternalStore } from "react";

/**
 * Notes de la démonstration : mémoire seule, aucune donnée n'est envoyée à Supabase.
 */
export interface DemoNote {
  body: string;
  updatedAt: string;
}

let notes = new Map<string, DemoNote>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useDemoNote(matchId: string): DemoNote | null {
  return useSyncExternalStore(
    subscribe,
    () => notes.get(matchId) ?? null,
    () => null,
  );
}

export function setDemoNote(matchId: string, body: string) {
  notes = new Map(notes).set(matchId, { body, updatedAt: new Date().toISOString() });
  emit();
}

export function removeDemoNote(matchId: string) {
  const next = new Map(notes);
  next.delete(matchId);
  notes = next;
  emit();
}
