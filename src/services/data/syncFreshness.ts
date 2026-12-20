import { formatRelative } from "@/lib/format";

/** Ligne renvoyée par la fonction public.get_sync_freshness (dates seulement). */
export interface SyncFreshnessRow {
  job: string;
  last_success_at: string | null;
  last_failure_at: string | null;
}

export interface FreshnessLine {
  job: string;
  label: string;
  failed: boolean;
  text: string;
}

const LABELS: Record<string, string> = {
  fixtures: "Calendrier",
  results: "Résultats",
  odds: "Cotes",
  standings: "Classements",
};

const ORDER = ["fixtures", "results", "odds", "standings"];

/**
 * Décrit, pour chaque synchronisation, l'état réellement enregistré : un échec plus récent
 * que le dernier succès est signalé comme tel. Aucun seuil de « retard » n'est inventé.
 */
export function describeFreshness(rows: SyncFreshnessRow[], now: Date = new Date()): FreshnessLine[] {
  return [...rows]
    .sort((a, b) => ORDER.indexOf(a.job) - ORDER.indexOf(b.job))
    .map((r) => {
      const label = LABELS[r.job] ?? r.job;
      const ok = r.last_success_at ? new Date(r.last_success_at).getTime() : null;
      const ko = r.last_failure_at ? new Date(r.last_failure_at).getTime() : null;
      const failed = ko !== null && (ok === null || ko > ok);
      if (failed && r.last_failure_at) {
        return { job: r.job, label, failed: true, text: `${label} : échec ${formatRelative(r.last_failure_at, now)}` };
      }
      if (r.last_success_at) {
        return { job: r.job, label, failed: false, text: `${label} : synchronisé ${formatRelative(r.last_success_at, now)}` };
      }
      return { job: r.job, label, failed: false, text: `${label} : aucune synchronisation enregistrée` };
    });
}
