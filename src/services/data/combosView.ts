/**
 * Générateur de combinaisons et simulateur : passage des données d'affichage
 * (MatchInsight, cotes) au modèle de calcul partagé avec la fonction Edge
 * « combinator », quotas et combinaisons enregistrées.
 */
import {
  buildModel,
  type Combination,
  decodeLegs,
  type GenerateResult,
  type LegSpec,
  type MatchModel,
  type ModelSource,
  type OddsRow,
  predicateFor,
  type SimulationResult,
} from "@combos/index.ts";
import type { Account } from "@/services/account";
import type { MatchInsight, UserRole } from "@/types/domain";

export type { OddsRow as ComboOddsRow };

/** Une rencontre est combinable avant le coup d'envoi, avec une matrice publiée par le moteur. */
export function combinability(i: MatchInsight, now = Date.now()): { ok: true } | { ok: false; reason: string } {
  if (i.match.status !== "scheduled" || new Date(i.match.kickoff).getTime() <= now + 120_000)
    return { ok: false, reason: "Rencontre commencée ou terminée" };
  if (!i.engine || i.engine.status !== "published") return { ok: false, reason: "Pas d'estimation publiée par le moteur" };
  if (!i.engine.scoreMatrix) return { ok: false, reason: "Matrice des scores indisponible" };
  return { ok: true };
}

/** Cotes 1X2 déjà chargées avec la rencontre (seule source en démonstration). */
export function oddsRowsFromInsight(i: MatchInsight): OddsRow[] {
  if (!i.odds) return [];
  return (["home", "draw", "away"] as const).map((selection) => ({
    market: "FT_1X2",
    selection,
    bookmaker: i.odds!.bookmaker,
    odds: i.odds![selection],
    observed_at: i.odds!.observedAt,
  }));
}

export function modelSourceOf(i: MatchInsight, oddsRows: readonly OddsRow[]): ModelSource {
  const e = i.engine;
  return {
    matchId: i.match.id,
    kickoff: i.match.kickoff,
    status: i.match.status,
    home: i.match.home.name,
    away: i.match.away.name,
    competition: i.competition.name,
    dataQuality: i.match.dataQuality.score,
    engine: e
      ? {
          status: e.status,
          engineVersion: e.engineVersion,
          uncertainty: e.uncertainty?.level ?? null,
          expectedGoals: e.expectedGoals,
          scoreMatrix: e.scoreMatrix,
        }
      : null,
    oddsRows,
  };
}

export function buildModels(
  insights: readonly MatchInsight[],
  oddsByMatch: Record<string, readonly OddsRow[]>,
  now = Date.now(),
): Map<string, MatchModel> {
  const out = new Map<string, MatchModel>();
  for (const i of insights) {
    if (!combinability(i, now).ok) continue;
    const m = buildModel(modelSourceOf(i, oddsByMatch[i.match.id] ?? []));
    if (m) out.set(m.matchId, m);
  }
  return out;
}

// ─── Échanges avec la fonction Edge ─────────────────────────────────

export interface ComboQuotaInfo {
  allowed: boolean;
  used?: number;
  limit?: number;
  remaining?: number;
  max_iterations?: number;
}

export interface GenerateResponse {
  result: GenerateResult;
  skipped: string[];
  quota: ComboQuotaInfo | null;
  generatedAt: string;
  /** Calcul effectué dans le navigateur (démonstration) */
  local: boolean;
}

export interface SimulateResponse {
  result: SimulationResult;
  quota: ComboQuotaInfo | null;
  generatedAt: string;
  local: boolean;
}

export class ComboRequestError extends Error {
  constructor(
    message: string,
    readonly reason: string | null = null,
  ) {
    super(message);
    this.name = "ComboRequestError";
  }
}

// ─── Quotas affichés ────────────────────────────────────────────────

export type ComboMetric = "combinations_per_day" | "simulations_per_day";

export interface QuotaView {
  unlimited: boolean;
  limit: number;
  used: number;
  remaining: number;
}

/** Les administrateurs n'ont pas de limite journalière (comme côté serveur). */
export function quotaView(account: Account | null, role: UserRole | undefined, metric: ComboMetric): QuotaView | null {
  if (role === "admin") return { unlimited: true, limit: Infinity, used: 0, remaining: Infinity };
  if (!account) return null;
  const limit = Number(account.plan.quotas[metric] ?? 0);
  const used = Number(account.usage_today[metric] ?? 0);
  return { unlimited: false, limit, used, remaining: Math.max(0, limit - used) };
}

export function quotaSentence(q: QuotaView | null, noun: [string, string]): string | null {
  if (!q) return null;
  if (q.unlimited) return "Administrateur : sans limite journalière.";
  const [one, many] = noun;
  return `${q.remaining} ${q.remaining > 1 ? many : one} restante${q.remaining > 1 ? "s" : ""} aujourd'hui sur ${q.limit}.`;
}

/** Nombre de tirages autorisé : offre de l'utilisateur, 100 000 pour un administrateur. */
export function maxIterations(account: Account | null, role: UserRole | undefined): number {
  if (role === "admin") return 100_000;
  if (role === "premium" && !account) return 50_000; // démonstration Premium
  return Math.min(100_000, Number(account?.plan.quotas.simulation_max_iterations ?? 10_000));
}

// ─── Combinaisons enregistrées ──────────────────────────────────────

export interface SavedSnapshot {
  probability: number | null;
  fairOdds: number | null;
  offeredOdds: number | null;
  date: string | null;
  legs: { label: string; matchLabel: string; kickoff: string }[];
  version: string | null;
}

export interface SavedCombination {
  id: string;
  name: string;
  legs: LegSpec[];
  snapshot: SavedSnapshot;
  createdAt: string;
}

export interface SavedRow {
  id: string;
  name: string;
  legs: unknown;
  snapshot: unknown;
  created_at: string;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);

export function parseSaved(row: SavedRow): SavedCombination {
  const legs = Array.isArray(row.legs)
    ? (row.legs as Record<string, unknown>[])
        .filter((l) => l && typeof l.matchId === "string" && typeof l.market === "string" && typeof l.selection === "string")
        .map((l) => ({ matchId: l.matchId as string, market: l.market as string, selection: l.selection as string }))
        .filter((l) => predicateFor(l.market, l.selection))
    : [];
  const s = (row.snapshot && typeof row.snapshot === "object" ? row.snapshot : {}) as Record<string, unknown>;
  const sLegs = Array.isArray(s.legs) ? (s.legs as Record<string, unknown>[]) : [];
  return {
    id: row.id,
    name: row.name,
    legs,
    createdAt: row.created_at,
    snapshot: {
      probability: num(s.probability),
      fairOdds: num(s.fairOdds),
      offeredOdds: num(s.offeredOdds),
      date: str(s.date),
      version: str(s.version),
      legs: sLegs.map((l) => ({ label: str(l.label) ?? "", matchLabel: str(l.matchLabel) ?? "", kickoff: str(l.kickoff) ?? "" })),
    },
  };
}

/** Instantané compact enregistré avec la combinaison : valeurs du modèle au moment de l'enregistrement. */
export function snapshotOf(c: Combination, date: string, version: string): SavedSnapshot {
  return {
    probability: c.probability,
    fairOdds: c.fairOdds,
    offeredOdds: c.offeredOdds,
    date,
    version,
    legs: c.legs.map((l) => ({ label: l.label, matchLabel: l.matchLabel, kickoff: l.kickoff })),
  };
}

export function defaultComboName(c: Combination, date: Date): string {
  const d = date.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
  return `Combinaison du ${d}, ${c.legs.length} sélection${c.legs.length > 1 ? "s" : ""}`;
}

/** Sélections lues dans l'URL (« legs »), limitées aux marchés combinables. */
export const legsFromParam = (value: string | null) => (value ? decodeLegs(value) : []);
