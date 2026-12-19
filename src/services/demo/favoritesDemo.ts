import { useSyncExternalStore } from "react";
import { DEMO_LEAGUES } from "./catalog";

/**
 * Favoris de la démonstration. Stockés en mémoire uniquement :
 * rien n'est envoyé à Supabase et tout repart au rechargement de la page.
 */

export type DemoFavorite = {
  id: string;
  entity_type: "competition";
  entity_id: string;
  label: string;
  created_at: string;
};

export type DemoCompetition = { id: string; name: string; country: string };

export const DEMO_COMPETITIONS: DemoCompetition[] = DEMO_LEAGUES.map(({ competition }) => ({
  id: competition.id,
  name: competition.name,
  country: competition.country,
}));

const SEED_IDS = DEMO_COMPETITIONS.slice(0, 2).map((c) => c.id);
const seedAt = new Date().toISOString();

let favorites: DemoFavorite[] = SEED_IDS.map((id) => {
  const c = DEMO_COMPETITIONS.find((x) => x.id === id)!;
  return { id: `demo-${id}`, entity_type: "competition", entity_id: id, label: c.name, created_at: seedAt };
});

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useDemoFavorites(): DemoFavorite[] {
  return useSyncExternalStore(
    subscribe,
    () => favorites,
    () => favorites,
  );
}

export function toggleDemoCompetition(id: string): "added" | "removed" {
  const existing = favorites.find((f) => f.entity_type === "competition" && f.entity_id === id);
  if (existing) {
    favorites = favorites.filter((f) => f !== existing);
    emit();
    return "removed";
  }
  const c = DEMO_COMPETITIONS.find((x) => x.id === id);
  if (!c) return "removed";
  favorites = [...favorites, { id: `demo-${id}`, entity_type: "competition", entity_id: id, label: c.name, created_at: new Date().toISOString() }];
  emit();
  return "added";
}

export function removeDemoFavorite(id: string): void {
  favorites = favorites.filter((f) => f.id !== id);
  emit();
}
