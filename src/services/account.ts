import type { Database, Json } from "@/services/supabase/types";
import type { UserRole } from "@/types/domain";

type Row<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];

export type PlanTier = Database["public"]["Enums"]["plan_tier"];

export interface PlanQuotas {
  ai_analyses_per_day: number;
  combinations_per_day: number;
  simulations_per_day: number;
  simulation_max_iterations: number;
  favorites_max: number;
}

export interface AccountPlan {
  id: PlanTier;
  name: string;
  rank: number;
  description: string;
  monthly_price_xof: number | null;
  quotas: PlanQuotas;
  features: string[];
}

export interface NotificationPrefs {
  odds_alerts: boolean;
  analysis_done: boolean;
  /** Absent sur les comptes créés avant la phase 8 : actif par défaut */
  match_updates?: boolean;
  email: boolean;
}

export interface Account {
  profile: Omit<Row<"profiles">, "notification_prefs"> & { notification_prefs: NotificationPrefs };
  plan: AccountPlan;
  staff_roles: Database["public"]["Enums"]["staff_role"][];
  usage_today: Partial<Record<keyof PlanQuotas, number>>;
  responsible_gaming: Row<"responsible_gaming"> | null;
  /** Abonnement en cours (Phase 10) : échéance et origine (paiement, administrateur) */
  subscription?: {
    plan_id: PlanTier;
    status: string;
    current_period_start: string | null;
    current_period_end: string | null;
    provider: string | null;
  } | null;
  /** Minutes d'utilisation comptées par le serveur aujourd'hui (UTC), tous appareils confondus */
  minutes_today?: number;
}

export const QUOTA_LABELS: Record<keyof PlanQuotas, string> = {
  ai_analyses_per_day: "Analyses IA par jour",
  combinations_per_day: "Combinaisons par jour",
  simulations_per_day: "Simulations par jour",
  simulation_max_iterations: "Tirages max. par simulation",
  favorites_max: "Favoris",
};

/** Le rôle affiché combine le rôle du personnel (admin) et l'offre souscrite. */
export function effectiveRole(account: Account | null): UserRole {
  if (!account) return "free";
  if (account.staff_roles.includes("admin")) return "admin";
  return account.plan.id;
}

export function parseAccount(raw: Json | null): Account | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as unknown as Account;
}

export function isSelfExcluded(account: Account | null, now = new Date()): string | null {
  const until = account?.responsible_gaming?.self_excluded_until;
  return until && new Date(until) > now ? until : null;
}

export function isSuspended(account: Account | null): { at: string; reason: string | null } | null {
  const at = account?.profile?.suspended_at;
  return at ? { at, reason: account?.profile?.suspended_reason ?? null } : null;
}

/** Limite quotidienne atteinte d'après le temps compté par le serveur. */
export function dailyLimitReached(account: Account | null): number | null {
  const limit = account?.responsible_gaming?.daily_session_limit_minutes ?? null;
  return limit != null && (account?.minutes_today ?? 0) >= limit ? limit : null;
}
