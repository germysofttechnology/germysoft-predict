/**
 * Logique de l'Edge Function « payments », indépendante de Deno et de Supabase (dépendances injectées).
 */
import {
  buildReturnUrl,
  type CheckoutInput,
  type CheckoutResult,
  cinetpayCheckout,
  cinetpayConfig,
  cinetpayHealth,
  cinetpayTokenValid,
  cinetpayVerify,
  type FetchFn,
  type Health,
  paystackCheckout,
  paystackConfig,
  paystackHealth,
  paystackSignatureValid,
  paystackVerify,
  ProviderError,
  type ProviderId,
  type Verification,
} from "./providers.ts";

export const PURCHASABLE = ["starter", "premium", "expert"] as const;
export type Source = "webhook" | "confirm" | "reconcile";

export interface Order {
  id: string;
  reference: string;
  user_id: string | null;
  plan_id: string;
  months: number;
  amount_xof: number;
  provider: ProviderId;
  status: string;
  created_at: string;
}

export interface Deps {
  env: (name: string) => string | undefined;
  fetch: FetchFn;
  notifyUrl: (provider: ProviderId) => string;
  appUrl: () => Promise<string | null>;
  begin: (userId: string, plan: string, months: number) => Promise<Record<string, unknown>>;
  setCheckout: (orderId: string, ok: boolean, url: string | null, providerTx: string | null, error: string | null) => Promise<void>;
  apply: (order: Order, v: Verification, source: Source) => Promise<Record<string, unknown>>;
  orderById: (id: string) => Promise<Order | null>;
  orderByReference: (reference: string) => Promise<Order | null>;
  toReconcile: (limit: number) => Promise<Order[]>;
  recordHealth: (provider: ProviderId, health: Health, missing: boolean) => Promise<void>;
}

export interface Result {
  status: number;
  body: Record<string, unknown>;
}

interface Ops {
  checkout: (input: CheckoutInput) => Promise<CheckoutResult>;
  verify: (reference: string) => Promise<Verification>;
  health: () => Promise<Health>;
}

export function providerOps(provider: ProviderId, deps: Pick<Deps, "env" | "fetch">): { ok: true; ops: Ops } | { ok: false; missing: string[] } {
  if (provider === "cinetpay") {
    const c = cinetpayConfig(deps.env);
    if (!c.ok) return c;
    return {
      ok: true,
      ops: {
        checkout: (i) => cinetpayCheckout(c.config, i, deps.fetch),
        verify: (r) => cinetpayVerify(c.config, r, deps.fetch),
        health: () => cinetpayHealth(c.config, deps.fetch),
      },
    };
  }
  const p = paystackConfig(deps.env);
  if (!p.ok) return p;
  return {
    ok: true,
    ops: {
      checkout: (i) => paystackCheckout(p.config, i, deps.fetch),
      verify: (r) => paystackVerify(p.config, r, deps.fetch),
      health: () => paystackHealth(p.config, deps.fetch),
    },
  };
}

const REFUSALS: Record<string, number> = {
  no_provider: 503,
  provider_unavailable: 503,
  price: 409,
  plan: 409,
  duration: 400,
  downgrade: 409,
  unlimited: 409,
  self_excluded: 403,
  suspended: 403,
  too_many: 429,
  email: 400,
};

export async function handleCheckout(deps: Deps, userId: string, body: Record<string, unknown>): Promise<Result> {
  const plan = body.plan;
  const months = body.months;
  if (typeof plan !== "string" || !(PURCHASABLE as readonly string[]).includes(plan)) {
    return { status: 400, body: { error: "Offre inconnue : starter, premium ou expert." } };
  }
  if (typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > 24) {
    return { status: 400, body: { error: "Durée invalide." } };
  }
  const appUrl = await deps.appUrl();
  if (buildReturnUrl(body.returnUrl, appUrl, "verification") === null) {
    return { status: 400, body: { error: "Adresse de retour refusée : elle doit mener à la page Abonnements de l'application." } };
  }
  const begun = await deps.begin(userId, plan, months);
  if (begun.ok !== true) {
    const reason = String(begun.reason ?? "refused");
    return { status: REFUSALS[reason] ?? 409, body: { error: String(begun.message ?? "Paiement impossible."), reason } };
  }
  const order = begun.order as Order & { buyer_email: string; buyer_name: string | null };
  const ops = providerOps(order.provider, deps);
  if (!ops.ok) {
    await deps.setCheckout(order.id, false, null, null, `Configuration incomplète : ${ops.missing.join(", ")}.`);
    return { status: 503, body: { error: "Le paiement en ligne est momentanément indisponible.", reason: "missing_config" } };
  }
  const returnUrl = buildReturnUrl(body.returnUrl, appUrl, order.id)!;
  const quote = (begun.quote ?? {}) as Record<string, unknown>;
  let res: CheckoutResult;
  try {
    res = await ops.ops.checkout({
      reference: order.reference,
      amount: order.amount_xof,
      description: `GermySoft-Predict ${String(quote.plan_name ?? plan)} ${months} x 30 jours`,
      email: order.buyer_email,
      name: order.buyer_name,
      returnUrl,
      notifyUrl: deps.notifyUrl(order.provider),
    });
  } catch (e) {
    res = { ok: false, error: `Prestataire injoignable : ${(e as Error).message}` };
  }
  await deps.setCheckout(order.id, res.ok, res.ok ? res.url : null, res.ok ? res.providerTx : null, res.ok ? null : res.error);
  if (!res.ok)
    return {
      status: 502,
      body: { error: "Le prestataire de paiement n'a pas pu ouvrir la page de paiement. Réessayez plus tard.", reason: "provider_error" },
    };
  return {
    status: 200,
    body: { url: res.url, order: { id: order.id, reference: order.reference, amount_xof: order.amount_xof, provider: order.provider }, quote },
  };
}

async function verifyAndApply(deps: Deps, order: Order, source: Source): Promise<Record<string, unknown>> {
  const ops = providerOps(order.provider, deps);
  if (!ops.ok) throw new ProviderError(`Configuration incomplète : ${ops.missing.join(", ")}.`);
  const v = await ops.ops.verify(order.reference);
  return deps.apply(order, v, source);
}

const FINAL = new Set(["paid", "refunded"]);

export async function handleConfirm(deps: Deps, userId: string, body: Record<string, unknown>): Promise<Result> {
  const id = body.order;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return { status: 400, body: { error: "Commande invalide." } };
  const order = await deps.orderById(id);
  if (!order || order.user_id !== userId) return { status: 404, body: { error: "Commande introuvable." } };
  if (FINAL.has(order.status) || Date.now() - new Date(order.created_at).getTime() > 72 * 3600 * 1000) {
    return { status: 200, body: { status: order.status } };
  }
  try {
    const r = await verifyAndApply(deps, order, "confirm");
    return {
      status: 200,
      body: { status: r.status ?? order.status, receipt: r.receipt ?? null, period_end: r.period_end ?? null, reason: r.reason ?? null },
    };
  } catch (e) {
    return {
      status: 502,
      body: {
        status: order.status,
        error: "Vérification impossible pour le moment : le prestataire ne répond pas. Réessayez dans quelques minutes.",
        detail: (e as Error).message,
      },
    };
  }
}

export async function handleWebhook(
  deps: Deps,
  provider: ProviderId,
  rawBody: string,
  headers: { get(name: string): string | null },
): Promise<Result> {
  let reference: string | null = null;
  if (provider === "cinetpay") {
    const c = cinetpayConfig(deps.env);
    if (!c.ok) return { status: 503, body: { error: "Configuration CinetPay incomplète." } };
    const form: Record<string, string> = {};
    const type = headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      try {
        for (const [k, v] of Object.entries(JSON.parse(rawBody) as Record<string, unknown>)) form[k] = v == null ? "" : String(v);
      } catch {
        return { status: 400, body: { error: "Notification illisible." } };
      }
    } else {
      new URLSearchParams(rawBody).forEach((v, k) => (form[k] = v));
    }
    if (!form.cpm_trans_id) return { status: 400, body: { error: "Notification sans transaction." } };
    if (form.cpm_site_id && form.cpm_site_id !== c.config.siteId) return { status: 400, body: { error: "Site inconnu." } };
    if (c.config.secretKey && !(await cinetpayTokenValid(c.config.secretKey, form, headers.get("x-token")))) {
      return { status: 401, body: { error: "Signature invalide." } };
    }
    reference = form.cpm_trans_id;
  } else {
    const p = paystackConfig(deps.env);
    if (!p.ok) return { status: 503, body: { error: "Configuration Paystack incomplète." } };
    if (!(await paystackSignatureValid(p.config.secretKey, rawBody, headers.get("x-paystack-signature")))) {
      return { status: 401, body: { error: "Signature invalide." } };
    }
    let event: { event?: string; data?: { reference?: string } };
    try {
      event = JSON.parse(rawBody);
    } catch {
      return { status: 400, body: { error: "Notification illisible." } };
    }
    if (!event.event?.startsWith("charge.") || !event.data?.reference) return { status: 200, body: { ignored: true } };
    reference = event.data.reference;
  }
  const order = await deps.orderByReference(reference);
  if (!order || order.provider !== provider) return { status: 200, body: { ignored: true } };
  try {
    const r = await verifyAndApply(deps, order, "webhook");
    return { status: 200, body: { status: r.status ?? null } };
  } catch (e) {
    // Le prestataire renverra la notification ; la vérification planifiée prendra aussi le relais.
    return { status: 502, body: { error: (e as Error).message } };
  }
}

export async function handleReconcile(deps: Deps, limit = 20): Promise<Result> {
  const orders = await deps.toReconcile(limit);
  const summary = { checked: 0, paid: 0, failed: 0, pending: 0, errors: [] as string[] };
  for (const order of orders) {
    try {
      const r = await verifyAndApply(deps, order, "reconcile");
      summary.checked++;
      if (r.status === "paid") summary.paid++;
      else if (r.status === "failed" || r.status === "cancelled") summary.failed++;
      else summary.pending++;
    } catch (e) {
      summary.errors.push(`${order.reference} : ${(e as Error).message}`.slice(0, 200));
    }
  }
  return { status: 200, body: summary };
}

export async function handleHealth(deps: Deps, provider: unknown): Promise<Result> {
  if (provider !== "cinetpay" && provider !== "paystack") return { status: 400, body: { error: "Prestataire inconnu : cinetpay ou paystack." } };
  const ops = providerOps(provider, deps);
  if (!ops.ok) {
    const message = `${ops.missing.join(" et ")} absent(s) de Supabase Secrets : ajoutez-les puis relancez le test.`;
    await deps.recordHealth(provider, { ok: false, message, latencyMs: null }, true);
    return { status: 412, body: { state: "missing_config", message } };
  }
  const h = await ops.ops.health();
  await deps.recordHealth(provider, h, false);
  return { status: h.ok ? 200 : 502, body: { state: h.ok ? "connected" : "error", message: h.message, latency_ms: h.latencyMs } };
}
