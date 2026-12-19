/**
 * Facturation et informations publiques (Phase 10).
 * Le navigateur ne voit jamais les clés des prestataires : la page de paiement est créée par l'Edge Function « payments ».
 */
import { env } from "@/config/env";
import { supabase } from "@/services/supabase/client";
import type { Database, Json } from "@/services/supabase/types";
import type { PlanTier } from "@/services/account";

export type PaymentOrder = Database["public"]["Tables"]["payment_orders"]["Row"];
export type OrderStatus = PaymentOrder["status"];
export type ReceiptRow = Database["public"]["Tables"]["receipts"]["Row"];

export interface LegalInfo {
  companyName?: string | null;
  legalForm?: string | null;
  capital?: string | null;
  rccm?: string | null;
  taxId?: string | null;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  director?: string | null;
  host?: string | null;
  dataProtection?: string | null;
}

export interface PublicSettings {
  legal: LegalInfo;
  responsibleGaming: { helpText: string | null; coolingOffHours: number };
  billing: { available: boolean; provider?: string | null; providerName?: string | null; durations: number[] };
}

export const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  legal: { companyName: "GermySoft-Technology", city: "Abidjan, Côte d'Ivoire" },
  responsibleGaming: { helpText: null, coolingOffHours: 24 },
  billing: { available: false, durations: [1, 3, 12] },
};

export const LEGAL_LABELS: Record<keyof LegalInfo, string> = {
  companyName: "Raison sociale",
  legalForm: "Forme juridique",
  capital: "Capital social",
  rccm: "RCCM",
  taxId: "Compte contribuable (NCC)",
  address: "Adresse du siège",
  city: "Ville et pays",
  phone: "Téléphone",
  email: "E-mail de contact",
  director: "Directeur de la publication",
  host: "Hébergeur",
  dataProtection: "Déclaration ou autorisation ARTCI",
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  created: "Créée",
  pending: "En attente de paiement",
  paid: "Payée",
  failed: "Échouée",
  cancelled: "Annulée",
  expired: "Expirée",
  refunded: "Remboursée",
};

export const PROVIDER_LABELS: Record<string, string> = { cinetpay: "CinetPay", paystack: "Paystack" };

export interface Quote {
  ok: boolean;
  reason?: string;
  message?: string;
  mode?: "new" | "extend" | "upgrade";
  plan?: PlanTier;
  plan_name?: string;
  months?: number;
  days?: number;
  unit_price_xof?: number;
  amount_xof?: number;
  credit_days?: number;
  current_plan?: PlanTier | null;
  current_end?: string | null;
  period_start?: string;
  period_end?: string;
}

export class BillingError extends Error {
  constructor(
    message: string,
    readonly reason: string | null = null,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

function asObject<T>(raw: Json | null): T | null {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as unknown as T) : null;
}

export async function fetchPublicSettings(): Promise<PublicSettings> {
  if (!supabase) return DEFAULT_PUBLIC_SETTINGS;
  const { data, error } = await supabase.rpc("get_public_settings");
  if (error) throw new Error(error.message);
  const s = asObject<Partial<PublicSettings>>(data);
  return {
    legal: { ...DEFAULT_PUBLIC_SETTINGS.legal, ...(s?.legal ?? {}) },
    responsibleGaming: { ...DEFAULT_PUBLIC_SETTINGS.responsibleGaming, ...(s?.responsibleGaming ?? {}) },
    billing: { ...DEFAULT_PUBLIC_SETTINGS.billing, ...(s?.billing ?? {}) },
  };
}

export async function fetchQuote(plan: PlanTier, months: number): Promise<Quote> {
  if (!supabase) throw new BillingError("Supabase n'est pas configuré.");
  const { data, error } = await supabase.rpc("payment_quote", { _plan: plan, _months: months });
  if (error) throw new BillingError(error.message);
  return asObject<Quote>(data) ?? { ok: false, message: "Devis indisponible." };
}

/** Adresse de retour vers la page Abonnements, selon le mode de routage de l'application. */
export function returnUrl(loc: Pick<Location, "origin" | "pathname"> = window.location): string {
  if (env.useHashRouter) return `${loc.origin}${loc.pathname}#/abonnements`;
  return `${loc.origin}/abonnements`;
}

async function invokePayments<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new BillingError("Supabase n'est pas configuré.");
  const { data, error } = await supabase.functions.invoke("payments", { body });
  if (error) {
    let message = error.message;
    let reason: string | null = null;
    try {
      const ctx = (error as { context?: Response }).context;
      const b = ctx ? await ctx.json() : null;
      if (b?.error) message = b.error;
      if (typeof b?.reason === "string") reason = b.reason;
    } catch {
      /* corps illisible : message d'origine conservé */
    }
    throw new BillingError(message, reason);
  }
  return data as T;
}

export function startCheckout(plan: PlanTier, months: number) {
  return invokePayments<{ url: string; order: { id: string; reference: string; amount_xof: number; provider: string } }>({
    action: "checkout",
    plan,
    months,
    returnUrl: returnUrl(),
  });
}

export function confirmOrder(orderId: string) {
  return invokePayments<{ status: OrderStatus; receipt?: string | null; period_end?: string | null; reason?: string | null }>({
    action: "confirm",
    order: orderId,
  });
}

export function paymentHealth(provider: "cinetpay" | "paystack") {
  return invokePayments<{ state: string; message: string; latency_ms?: number | null }>({ action: "health", provider });
}

export function reconcilePayments() {
  return invokePayments<{ checked: number; paid: number; failed: number; pending: number; errors: string[] }>({ action: "reconcile" });
}

export async function fetchMyOrders(): Promise<PaymentOrder[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from("payment_orders").select("*").order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function fetchMyReceipts(): Promise<ReceiptRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from("receipts").select("*").order("issued_at", { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function fetchReceipt(id: string): Promise<ReceiptRow | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from("receipts").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** Format monétaire FCFA (espaces fines insécables comme séparateur de milliers). */
export function formatXof(amount: number | null | undefined): string {
  if (amount == null) return "—";
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(amount)} FCFA`;
}

// Même règle que private.discounted() côté serveur : multiple de 5 inférieur, 100 FCFA minimum.
// Sert uniquement à l'aperçu dans l'administration ; le serveur reste la référence.
export function applyDiscount(base: number, percent: number): number {
  return Math.max(100, Math.floor((base * (100 - percent)) / 100 / 5) * 5);
}
