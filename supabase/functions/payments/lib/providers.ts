/**
 * Adaptateurs de paiement (CinetPay, Paystack) — fonctions pures, testées par Vitest.
 *
 * Règle centrale : une notification ou un retour navigateur ne prouve rien. Le statut, le montant et la devise
 * sont toujours relus auprès de l'API du prestataire avant d'accorder une période d'abonnement.
 * Un code inconnu n'est jamais interprété comme un échec ou un succès : la commande reste en attente.
 */

export type ProviderId = "cinetpay" | "paystack";
export type Outcome = "success" | "pending" | "failed" | "cancelled";
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface Verification {
  outcome: Outcome;
  amount: number | null;
  currency: string | null;
  providerTx: string | null;
  method: string | null;
  message: string | null;
  code: string | null;
}

export interface CheckoutInput {
  reference: string;
  amount: number;
  description: string;
  email: string;
  name: string | null;
  returnUrl: string;
  notifyUrl: string;
}

export type CheckoutResult = { ok: true; url: string; providerTx: string | null } | { ok: false; error: string };

export interface Health {
  ok: boolean;
  message: string;
  latencyMs: number | null;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface CinetPayConfig {
  apiKey: string;
  siteId: string;
  secretKey: string | null;
}
export interface PaystackConfig {
  secretKey: string;
}

type Env = (name: string) => string | undefined;
const read = (env: Env, name: string) => env(name)?.trim() || null;

export function cinetpayConfig(env: Env): { ok: true; config: CinetPayConfig } | { ok: false; missing: string[] } {
  const apiKey = read(env, "CINETPAY_API_KEY");
  const siteId = read(env, "CINETPAY_SITE_ID");
  const missing = [!apiKey && "CINETPAY_API_KEY", !siteId && "CINETPAY_SITE_ID"].filter(Boolean) as string[];
  if (missing.length) return { ok: false, missing };
  return { ok: true, config: { apiKey: apiKey!, siteId: siteId!, secretKey: read(env, "CINETPAY_SECRET_KEY") } };
}

export function paystackConfig(env: Env): { ok: true; config: PaystackConfig } | { ok: false; missing: string[] } {
  const secretKey = read(env, "PAYSTACK_SECRET_KEY");
  return secretKey ? { ok: true, config: { secretKey } } : { ok: false, missing: ["PAYSTACK_SECRET_KEY"] };
}

// ─── Utilitaires ──────────────────────────────────────────────────────

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function hmacHex(algorithm: "SHA-256" | "SHA-512", key: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: algorithm }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Description acceptée par les opérateurs : lettres sans accent, chiffres, espaces et tirets. */
export function plainDescription(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 -]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

const toInt = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.round(n) : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return { message: text.slice(0, 200) };
  }
}

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t0 = Date.now();
  const r = await fn();
  return [r, Date.now() - t0];
}

// ─── CinetPay ─────────────────────────────────────────────────────────

const CINETPAY = "https://api-checkout.cinetpay.com/v2";
/** Codes qui signalent un problème d'identifiants ou de compte, pas un résultat de paiement. */
const CINETPAY_CONFIG_CODES = new Set(["608", "609", "613", "625"]);

export async function cinetpayCheckout(cfg: CinetPayConfig, input: CheckoutInput, fetchFn: FetchFn): Promise<CheckoutResult> {
  const [first, ...rest] = (input.name ?? "").trim().split(/\s+/);
  const res = await fetchFn(`${CINETPAY}/payment`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      apikey: cfg.apiKey,
      site_id: cfg.siteId,
      transaction_id: input.reference,
      amount: input.amount,
      currency: "XOF",
      description: plainDescription(input.description),
      notify_url: input.notifyUrl,
      return_url: input.returnUrl,
      // La carte bancaire exige l'adresse postale du client, que l'application ne collecte pas.
      channels: "MOBILE_MONEY,WALLET",
      lang: "fr",
      metadata: input.reference,
      customer_email: input.email,
      customer_name: rest.join(" ") || first || undefined,
      customer_surname: first || undefined,
    }),
  });
  const body = await readJson(res);
  const data = (body.data ?? {}) as Record<string, unknown>;
  const url = str(data.payment_url);
  if (res.ok && str(body.code) === "201" && url && url.startsWith("https://")) {
    return { ok: true, url, providerTx: str(data.payment_token) };
  }
  return {
    ok: false,
    error: `CinetPay a refusé la création du paiement (${[str(body.code), str(body.message), str(body.description)].filter(Boolean).join(" · ") || `HTTP ${res.status}`}).`,
  };
}

export function mapCinetPay(body: Record<string, unknown>): Verification {
  const code = str(body.code);
  const data = (body.data ?? {}) as Record<string, unknown>;
  const status = str(data.status)?.toUpperCase() ?? null;
  const base = {
    amount: toInt(data.amount),
    currency: str(data.currency)?.toUpperCase() ?? null,
    providerTx: str(data.operator_id) ?? str(data.payment_token) ?? null,
    method: str(data.payment_method),
    code,
  };
  if (code && CINETPAY_CONFIG_CODES.has(code)) {
    throw new ProviderError(`CinetPay : identifiants ou compte invalides (${code} ${str(body.message) ?? ""}).`.trim());
  }
  if (code === "00" && status === "ACCEPTED") return { ...base, outcome: "success", message: null };
  if (status === "REFUSED" || code === "600" || code === "602") {
    return { ...base, outcome: "failed", message: str(body.message) ?? "Paiement refusé par l'opérateur." };
  }
  if (code === "627" || status === "CANCELED" || status === "CANCELLED") {
    return { ...base, outcome: "cancelled", message: "Paiement annulé." };
  }
  return { ...base, outcome: "pending", message: str(body.message) };
}

export async function cinetpayVerify(cfg: CinetPayConfig, reference: string, fetchFn: FetchFn): Promise<Verification> {
  const res = await fetchFn(`${CINETPAY}/payment/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apikey: cfg.apiKey, site_id: cfg.siteId, transaction_id: reference }),
  });
  if (res.status >= 500) throw new ProviderError(`CinetPay indisponible (HTTP ${res.status}).`, res.status);
  return mapCinetPay(await readJson(res));
}

/** Test réel : vérification d'une transaction inexistante. Des identifiants refusés renvoient un code d'authentification. */
export async function cinetpayHealth(cfg: CinetPayConfig, fetchFn: FetchFn): Promise<Health> {
  try {
    const [res, latency] = await timed(() =>
      fetchFn(`${CINETPAY}/payment/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apikey: cfg.apiKey, site_id: cfg.siteId, transaction_id: `GSPTEST${Date.now()}` }),
      }),
    );
    const body = await readJson(res);
    const code = str(body.code);
    if (res.status >= 500 || !code) return { ok: false, message: `CinetPay ne répond pas correctement (HTTP ${res.status}).`, latencyMs: latency };
    if (CINETPAY_CONFIG_CODES.has(code)) {
      return {
        ok: false,
        message: `CinetPay refuse les identifiants (${code} ${str(body.message) ?? ""}). Vérifiez CINETPAY_API_KEY et CINETPAY_SITE_ID.`.trim(),
        latencyMs: latency,
      };
    }
    return { ok: true, message: `Identifiants acceptés par CinetPay (réponse ${code}).`, latencyMs: latency };
  } catch (e) {
    return { ok: false, message: `CinetPay injoignable : ${(e as Error).message}`, latencyMs: null };
  }
}

/** Champs signés par CinetPay dans l'en-tête x-token (HMAC-SHA256, clé secrète du compte), dans cet ordre. */
export const CINETPAY_TOKEN_FIELDS = [
  "cpm_site_id",
  "cpm_trans_id",
  "cpm_trans_date",
  "cpm_amount",
  "cpm_currency",
  "signature",
  "payment_method",
  "cel_phone_num",
  "cpm_phone_prefixe",
  "cpm_language",
  "cpm_version",
  "cpm_payment_config",
  "cpm_page_action",
  "cpm_custom",
  "cpm_designation",
  "cpm_error_message",
] as const;

export async function cinetpayTokenValid(secretKey: string, form: Record<string, string>, token: string | null): Promise<boolean> {
  if (!token) return false;
  const message = CINETPAY_TOKEN_FIELDS.map((k) => form[k] ?? "").join("");
  return timingSafeEqual(await hmacHex("SHA-256", secretKey, message), token.trim().toLowerCase());
}

// ─── Paystack ─────────────────────────────────────────────────────────

const PAYSTACK = "https://api.paystack.co";

export async function paystackCheckout(cfg: PaystackConfig, input: CheckoutInput, fetchFn: FetchFn): Promise<CheckoutResult> {
  const res = await fetchFn(`${PAYSTACK}/transaction/initialize`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.secretKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      email: input.email,
      amount: input.amount * 100, // XOF exprimé en centièmes
      currency: "XOF",
      reference: input.reference,
      callback_url: input.returnUrl,
      channels: ["mobile_money", "card"],
      metadata: { reference: input.reference, description: input.description },
    }),
  });
  const body = await readJson(res);
  const data = (body.data ?? {}) as Record<string, unknown>;
  const url = str(data.authorization_url);
  if (res.ok && body.status === true && url && url.startsWith("https://")) return { ok: true, url, providerTx: str(data.access_code) };
  return { ok: false, error: `Paystack a refusé la création du paiement (${str(body.message) ?? `HTTP ${res.status}`}).` };
}

export function mapPaystack(httpStatus: number, body: Record<string, unknown>): Verification {
  const data = (body.data ?? {}) as Record<string, unknown>;
  const status = str(data.status)?.toLowerCase() ?? null;
  const amount = toInt(data.amount);
  const base = {
    amount: amount === null ? null : Math.round(amount / 100),
    currency: str(data.currency)?.toUpperCase() ?? null,
    providerTx: str(data.id),
    method: str(data.channel),
    code: status,
  };
  if (httpStatus === 401) throw new ProviderError("Paystack : clé secrète refusée.", 401);
  if (httpStatus >= 500) throw new ProviderError(`Paystack indisponible (HTTP ${httpStatus}).`, httpStatus);
  if (httpStatus === 404 || (httpStatus === 400 && /not found/i.test(str(body.message) ?? ""))) {
    return { ...base, outcome: "pending", message: "Transaction pas encore enregistrée chez Paystack." };
  }
  if (body.status !== true) return { ...base, outcome: "pending", message: str(body.message) };
  if (status === "success") return { ...base, outcome: "success", message: null };
  if (status === "failed" || status === "reversed") return { ...base, outcome: "failed", message: str(data.gateway_response) ?? "Paiement refusé." };
  return { ...base, outcome: "pending", message: str(data.gateway_response) };
}

export async function paystackVerify(cfg: PaystackConfig, reference: string, fetchFn: FetchFn): Promise<Verification> {
  const res = await fetchFn(`${PAYSTACK}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${cfg.secretKey}` },
  });
  return mapPaystack(res.status, await readJson(res));
}

/** Test réel : lecture du solde du compte (aucune transaction créée). */
export async function paystackHealth(cfg: PaystackConfig, fetchFn: FetchFn): Promise<Health> {
  try {
    const [res, latency] = await timed(() => fetchFn(`${PAYSTACK}/balance`, { headers: { Authorization: `Bearer ${cfg.secretKey}` } }));
    const body = await readJson(res);
    if (res.ok && body.status === true) return { ok: true, message: "Clé secrète acceptée par Paystack.", latencyMs: latency };
    if (res.status === 401) return { ok: false, message: "Paystack refuse la clé secrète : vérifiez PAYSTACK_SECRET_KEY.", latencyMs: latency };
    return { ok: false, message: `Paystack : ${str(body.message) ?? `HTTP ${res.status}`}.`, latencyMs: latency };
  } catch (e) {
    return { ok: false, message: `Paystack injoignable : ${(e as Error).message}`, latencyMs: null };
  }
}

export async function paystackSignatureValid(secretKey: string, rawBody: string, signature: string | null): Promise<boolean> {
  if (!signature) return false;
  return timingSafeEqual(await hmacHex("SHA-512", secretKey, rawBody), signature.trim().toLowerCase());
}

// ─── Adresse de retour ───────────────────────────────────────────────

/**
 * Adresse de retour après paiement : même origine que l'adresse de l'application (si elle est renseignée),
 * sinon https ou localhost ; uniquement vers la page Abonnements. Le numéro de commande est ajouté.
 */
export function buildReturnUrl(requested: unknown, appUrl: string | null, orderId: string): string | null {
  if (typeof requested !== "string" || requested.length > 500) return null;
  let url: URL;
  try {
    url = new URL(requested);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (appUrl) {
    try {
      if (url.origin !== new URL(appUrl).origin) return null;
    } catch {
      return null;
    }
  } else if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.hash.startsWith("#/")) {
    const [path] = url.hash.slice(1).split("?");
    if (path !== "/abonnements") return null;
    url.hash = `#/abonnements?commande=${encodeURIComponent(orderId)}`;
    return url.toString();
  }
  if (url.pathname.replace(/\/+$/, "").split("/").pop() !== "abonnements") return null;
  url.search = `?commande=${encodeURIComponent(orderId)}`;
  url.hash = "";
  return url.toString();
}
