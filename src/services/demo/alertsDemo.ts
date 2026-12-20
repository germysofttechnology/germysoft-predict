import { useSyncExternalStore } from "react";
import type { UserOddsAlert } from "@/services/data/oddsAlerts";

/**
 * Alertes de la démonstration : mémoire seule. Elles ne sont jamais surveillées
 * et aucune notification n'est envoyée.
 */
let alerts: UserOddsAlert[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useDemoAlerts(): UserOddsAlert[] {
  return useSyncExternalStore(
    subscribe,
    () => alerts,
    () => alerts,
  );
}

export function addDemoAlert(alert: UserOddsAlert) {
  alerts = [alert, ...alerts];
  emit();
}

export function removeDemoAlert(id: string) {
  alerts = alerts.filter((a) => a.id !== id);
  emit();
}
