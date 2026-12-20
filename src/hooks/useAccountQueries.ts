import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/services/supabase/client";
import type { AccountPlan } from "@/services/account";
import type { SyncFreshnessRow } from "@/services/data/syncFreshness";

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré sur ce déploiement.");
  return supabase;
}

export function usePlans() {
  return useQuery({
    queryKey: ["plans"],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await db().from("plans").select("id, name, rank, description, monthly_price_xof, quotas, features").order("rank");
      if (error) throw new Error(error.message);
      return data as unknown as AccountPlan[];
    },
  });
}

/** Prix par durée (mois) publiés par l'administration. Lecture publique (RLS : anon et authenticated). */
export function usePlanPrices() {
  return useQuery({
    queryKey: ["plan-prices"],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await db().from("plan_prices").select("plan_id, months, price_xof");
      if (error) throw new Error(error.message);
      return data as unknown as { plan_id: string; months: number; price_xof: number }[];
    },
  });
}

export interface PublicPromotion {
  plan_id: string;
  months: number | null;
  percent: number;
  label: string;
  ends_at: string;
}

/** Promotions en cours (fonction publique : aucun identifiant ni auteur exposé). */
export function usePublicPromotions() {
  return useQuery({
    queryKey: ["public-promotions"],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await db().rpc("get_public_promotions");
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as PublicPromotion[];
    },
  });
}

/** Dernier succès et dernier échec de chaque synchronisation (connecté seulement, sans message fournisseur). */
export function useSyncFreshness(enabled: boolean) {
  return useQuery({
    queryKey: ["sync-freshness"],
    enabled: enabled && Boolean(supabase),
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await db().rpc("get_sync_freshness");
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as SyncFreshnessRow[];
    },
  });
}

export function useCompetitions() {
  return useQuery({
    queryKey: ["competitions"],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await db().from("competitions").select("id, code, name, country, kind, priority, active").order("priority");
      if (error) throw new Error(error.message);
      return data;
    },
  });
}

export function useFavorites(userId: string | undefined) {
  return useQuery({
    queryKey: ["favorites", userId],
    enabled: Boolean(supabase && userId),
    queryFn: async () => {
      const { data, error } = await db()
        .from("favorites")
        .select("id, entity_type, entity_id, label, created_at")
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return data;
    },
  });
}

// ─── Phase 10 : informations publiques, commandes et reçus ─────────────
export function usePublicSettings() {
  return useQuery({
    queryKey: ["public-settings"],
    staleTime: 5 * 60_000,
    queryFn: () => import("@/services/billing").then((m) => m.fetchPublicSettings()),
  });
}

export function useMyOrders(userId: string | undefined) {
  return useQuery({
    queryKey: ["payment-orders", userId],
    enabled: Boolean(supabase && userId),
    queryFn: () => import("@/services/billing").then((m) => m.fetchMyOrders()),
  });
}

export function useMyReceipts(userId: string | undefined) {
  return useQuery({
    queryKey: ["receipts", userId],
    enabled: Boolean(supabase && userId),
    queryFn: () => import("@/services/billing").then((m) => m.fetchMyReceipts()),
  });
}
