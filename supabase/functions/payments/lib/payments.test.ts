import { describe, expect, it } from "vitest";
import { type Deps, handleCheckout, handleConfirm, handleHealth, handleReconcile, handleWebhook, type Order } from "./handler.ts";
import {
  buildReturnUrl,
  CINETPAY_TOKEN_FIELDS,
  cinetpayHealth,
  cinetpayTokenValid,
  hmacHex,
  mapCinetPay,
  mapPaystack,
  paystackCheckout,
  paystackHealth,
  paystackSignatureValid,
  plainDescription,
  ProviderError,
  type Verification,
} from "./providers.ts";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const CP = { apiKey: "k", siteId: "123", secretKey: "s3cret" };
const PS = { secretKey: "sk_test_x" };

describe("adaptateur CinetPay", () => {
  it("statuts : seul ACCEPTED avec le code 00 vaut paiement", () => {
    const ok = mapCinetPay({
      code: "00",
      message: "SUCCES",
      data: { amount: "2000", currency: "XOF", status: "ACCEPTED", payment_method: "OM", operator_id: "MP1" },
    });
    expect(ok).toMatchObject({ outcome: "success", amount: 2000, currency: "XOF", method: "OM", providerTx: "MP1" });
    expect(mapCinetPay({ code: "662", message: "WAITING_CUSTOMER_PAYMENT", data: { status: "WAITING_FOR_CUSTOMER" } }).outcome).toBe("pending");
    expect(mapCinetPay({ code: "623", message: "WAITING_CUSTOMER_TO_VALIDATE" }).outcome).toBe("pending");
    expect(mapCinetPay({ code: "600", message: "PAYMENT_FAILED", data: { status: "REFUSED" } }).outcome).toBe("failed");
    expect(mapCinetPay({ code: "627", message: "TRANSACTION_CANCEL" }).outcome).toBe("cancelled");
    expect(mapCinetPay({ code: "00", data: { status: "ACCEPTED_BUT_ODD" } }).outcome).toBe("pending");
    expect(mapCinetPay({ code: "999" }).outcome).toBe("pending");
  });

  it("identifiants refusés : erreur de configuration, jamais un échec de paiement", () => {
    expect(() => mapCinetPay({ code: "609", message: "AUTH_NOT_FOUND" })).toThrow(ProviderError);
  });

  it("test de connexion : code d'authentification = échec, autre réponse structurée = identifiants acceptés", async () => {
    const refused = await cinetpayHealth(CP, async () => json(200, { code: "609", message: "AUTH_NOT_FOUND" }));
    expect(refused.ok).toBe(false);
    expect(refused.message).toMatch(/refuse les identifiants/);
    const accepted = await cinetpayHealth(CP, async () => json(200, { code: "627", message: "TRANSACTION_CANCEL" }));
    expect(accepted).toMatchObject({ ok: true });
    expect((await cinetpayHealth(CP, async () => json(503, {}))).ok).toBe(false);
    expect((await cinetpayHealth(CP, async () => Promise.reject(new Error("réseau")))).ok).toBe(false);
  });

  it("signature x-token : HMAC-SHA256 des champs dans l'ordre documenté", async () => {
    const form: Record<string, string> = {
      cpm_site_id: "123",
      cpm_trans_id: "GSPABC",
      cpm_amount: "2000",
      cpm_currency: "XOF",
      payment_method: "OM",
    };
    const token = await hmacHex("SHA-256", "s3cret", CINETPAY_TOKEN_FIELDS.map((k) => form[k] ?? "").join(""));
    expect(await cinetpayTokenValid("s3cret", form, token)).toBe(true);
    expect(await cinetpayTokenValid("s3cret", { ...form, cpm_amount: "20" }, token)).toBe(false);
    expect(await cinetpayTokenValid("autre", form, token)).toBe(false);
    expect(await cinetpayTokenValid("s3cret", form, null)).toBe(false);
  });

  it("description sans accents ni caractères spéciaux", () => {
    expect(plainDescription("GermySoft-Predict Premium — 3 × 30 jours & été")).toBe("GermySoft-Predict Premium 3 30 jours ete");
  });
});

describe("adaptateur Paystack", () => {
  it("montants XOF en centièmes, statuts", () => {
    const v = mapPaystack(200, { status: true, data: { status: "success", amount: 500000, currency: "XOF", channel: "mobile_money", id: 42 } });
    expect(v).toMatchObject({ outcome: "success", amount: 5000, currency: "XOF", method: "mobile_money", providerTx: "42" });
    expect(mapPaystack(200, { status: true, data: { status: "abandoned" } }).outcome).toBe("pending");
    expect(mapPaystack(200, { status: true, data: { status: "failed", gateway_response: "Declined" } })).toMatchObject({
      outcome: "failed",
      message: "Declined",
    });
    expect(mapPaystack(400, { status: false, message: "Transaction reference not found" }).outcome).toBe("pending");
    expect(() => mapPaystack(401, { status: false })).toThrow(ProviderError);
    expect(() => mapPaystack(502, {})).toThrow(ProviderError);
  });

  it("création : montant ×100, canaux mobile money et carte, adresse https exigée", async () => {
    let sent: Record<string, unknown> = {};
    const ok = await paystackCheckout(
      PS,
      { reference: "GSPX", amount: 2000, description: "d", email: "a@b.ci", name: null, returnUrl: "https://app/#/abonnements", notifyUrl: "" },
      async (_u, init) => {
        sent = JSON.parse(String(init?.body));
        return json(200, { status: true, data: { authorization_url: "https://checkout.paystack.com/abc", access_code: "ac" } });
      },
    );
    expect(ok).toEqual({ ok: true, url: "https://checkout.paystack.com/abc", providerTx: "ac" });
    expect(sent).toMatchObject({ amount: 200000, currency: "XOF", reference: "GSPX", channels: ["mobile_money", "card"] });
    const ko = await paystackCheckout(
      PS,
      { reference: "GSPX", amount: 2000, description: "d", email: "a@b.ci", name: null, returnUrl: "", notifyUrl: "" },
      async () => json(200, { status: true, data: { authorization_url: "http://insecure" } }),
    );
    expect(ko.ok).toBe(false);
  });

  it("test de connexion et signature HMAC-SHA512", async () => {
    expect((await paystackHealth(PS, async () => json(200, { status: true, data: [] }))).ok).toBe(true);
    expect((await paystackHealth(PS, async () => json(401, { status: false }))).message).toMatch(/refuse la clé/);
    const body = JSON.stringify({ event: "charge.success", data: { reference: "GSPX" } });
    const sig = await hmacHex("SHA-512", PS.secretKey, body);
    expect(await paystackSignatureValid(PS.secretKey, body, sig)).toBe(true);
    expect(await paystackSignatureValid(PS.secretKey, body + " ", sig)).toBe(false);
  });
});

describe("adresse de retour", () => {
  const id = "11111111-1111-1111-1111-111111111111";
  it("routeur à hachage et routeur classique", () => {
    expect(buildReturnUrl("https://predict.ci/#/abonnements", "https://predict.ci", id)).toBe(`https://predict.ci/#/abonnements?commande=${id}`);
    expect(buildReturnUrl("https://predict.ci/abonnements?x=1", "https://predict.ci", id)).toBe(`https://predict.ci/abonnements?commande=${id}`);
    expect(buildReturnUrl("http://localhost:5173/#/abonnements", null, id)).toContain("commande=");
  });
  it("refus : autre origine, autre page, http public, identifiants dans l'adresse", () => {
    expect(buildReturnUrl("https://pirate.ci/#/abonnements", "https://predict.ci", id)).toBeNull();
    expect(buildReturnUrl("https://predict.ci/#/admin", "https://predict.ci", id)).toBeNull();
    expect(buildReturnUrl("http://predict.ci/#/abonnements", null, id)).toBeNull();
    expect(buildReturnUrl("https://u:p@predict.ci/#/abonnements", null, id)).toBeNull();
    expect(buildReturnUrl(42, null, id)).toBeNull();
  });
});

// ─── Logique de la fonction ─────────────────────────────────────────

function makeDeps(input: Partial<Omit<Deps, "env">> & { env?: Record<string, string> } = {}) {
  const { env: envOver, ...over } = input;
  const env = { CINETPAY_API_KEY: "k", CINETPAY_SITE_ID: "123", CINETPAY_SECRET_KEY: "s3cret", PAYSTACK_SECRET_KEY: "sk", ...(envOver ?? {}) };
  const order: Order = {
    id: "11111111-1111-1111-1111-111111111111",
    reference: "GSPAAAAABBBBBCCCCCDD",
    user_id: "u1",
    plan_id: "starter",
    months: 1,
    amount_xof: 2000,
    provider: "cinetpay",
    status: "pending",
    created_at: new Date().toISOString(),
  };
  const calls = { setCheckout: [] as unknown[][], apply: [] as [Verification, string][], health: [] as unknown[][] };
  const deps: Deps = {
    env: (k) => (env as Record<string, string>)[k],
    fetch: async () => json(200, { code: "00", data: { amount: "2000", currency: "XOF", status: "ACCEPTED" } }),
    notifyUrl: (p) => `https://x.supabase.co/functions/v1/payments?provider=${p}`,
    appUrl: async () => "https://predict.ci",
    begin: async () => ({
      ok: true,
      order: { ...order, status: "created", buyer_email: "a@b.ci", buyer_name: "Awa Koné" },
      quote: { plan_name: "Starter" },
    }),
    setCheckout: async (...a) => void calls.setCheckout.push(a),
    apply: async (_o, v, s) => {
      calls.apply.push([v, s]);
      return { status: v.outcome === "success" ? "paid" : v.outcome };
    },
    orderById: async (id) => (id === order.id ? order : null),
    orderByReference: async (r) => (r === order.reference ? order : null),
    toReconcile: async () => [order],
    recordHealth: async (...a) => void calls.health.push(a),
    ...over,
  };
  return { deps, calls, order };
}

describe("fonction payments", () => {
  it("commande : page de paiement CinetPay, notification et retour configurés", async () => {
    let sent: Record<string, unknown> = {};
    const { deps, calls } = makeDeps({
      fetch: async (_u, init) => {
        sent = JSON.parse(String(init?.body));
        return json(200, { code: "201", data: { payment_url: "https://checkout.cinetpay.com/payment/tok", payment_token: "tok" } });
      },
    });
    const r = await handleCheckout(deps, "u1", { plan: "starter", months: 1, returnUrl: "https://predict.ci/#/abonnements" });
    expect(r.status).toBe(200);
    expect(r.body.url).toBe("https://checkout.cinetpay.com/payment/tok");
    expect(sent).toMatchObject({
      transaction_id: "GSPAAAAABBBBBCCCCCDD",
      amount: 2000,
      currency: "XOF",
      channels: "MOBILE_MONEY,WALLET",
      customer_surname: "Awa",
      customer_name: "Koné",
    });
    expect(String(sent.return_url)).toContain("commande=11111111");
    expect(String(sent.notify_url)).toContain("provider=cinetpay");
    expect(calls.setCheckout[0]).toEqual(["11111111-1111-1111-1111-111111111111", true, "https://checkout.cinetpay.com/payment/tok", "tok", null]);
  });

  it("commande : refus explicites (offre, durée, retour, refus de la base, prestataire)", async () => {
    const { deps } = makeDeps();
    expect((await handleCheckout(deps, "u1", { plan: "free", months: 1, returnUrl: "https://predict.ci/#/abonnements" })).status).toBe(400);
    expect((await handleCheckout(deps, "u1", { plan: "starter", months: 1.5, returnUrl: "https://predict.ci/#/abonnements" })).status).toBe(400);
    expect((await handleCheckout(deps, "u1", { plan: "starter", months: 1, returnUrl: "https://pirate.ci/#/abonnements" })).status).toBe(400);
    const excluded = makeDeps({
      begin: async () => ({ ok: false, reason: "self_excluded", message: "Aucun achat n'est possible pendant une auto-exclusion." }),
    });
    const r = await handleCheckout(excluded.deps, "u1", { plan: "starter", months: 1, returnUrl: "https://predict.ci/#/abonnements" });
    expect(r).toMatchObject({ status: 403, body: { reason: "self_excluded" } });
    const down = makeDeps({ fetch: async () => json(200, { code: "608", message: "MINIMUM_REQUIRED_FIELDS" }) });
    const r2 = await handleCheckout(down.deps, "u1", { plan: "starter", months: 1, returnUrl: "https://predict.ci/#/abonnements" });
    expect(r2.status).toBe(502);
    expect(down.calls.setCheckout[0][1]).toBe(false);
  });

  it("confirmation : uniquement pour le titulaire, statut relu chez le prestataire", async () => {
    const { deps, calls, order } = makeDeps();
    expect((await handleConfirm(deps, "u2", { order: order.id })).status).toBe(404);
    const r = await handleConfirm(deps, "u1", { order: order.id });
    expect(r.body.status).toBe("paid");
    expect(calls.apply[0][1]).toBe("confirm");
    const paid = makeDeps({ orderById: async () => ({ ...order, status: "paid" }) });
    expect((await handleConfirm(paid.deps, "u1", { order: order.id })).body.status).toBe("paid");
    expect(paid.calls.apply.length).toBe(0);
  });

  it("notification CinetPay : signature exigée, statut toujours vérifié par l'API", async () => {
    const { deps, calls } = makeDeps();
    const form = { cpm_site_id: "123", cpm_trans_id: "GSPAAAAABBBBBCCCCCDD", cpm_amount: "2000", cpm_currency: "XOF" };
    const raw = new URLSearchParams(form).toString();
    const headers = (token: string | null) =>
      new Headers({ "content-type": "application/x-www-form-urlencoded", ...(token ? { "x-token": token } : {}) });
    expect((await handleWebhook(deps, "cinetpay", raw, headers("faux"))).status).toBe(401);
    const token = await hmacHex("SHA-256", "s3cret", CINETPAY_TOKEN_FIELDS.map((k) => (form as Record<string, string>)[k] ?? "").join(""));
    const r = await handleWebhook(deps, "cinetpay", raw, headers(token));
    expect(r).toMatchObject({ status: 200, body: { status: "paid" } });
    expect(calls.apply[0][1]).toBe("webhook");
    expect((await handleWebhook(deps, "cinetpay", new URLSearchParams({ ...form, cpm_site_id: "999" }).toString(), headers(token))).status).toBe(400);
  });

  it("notification Paystack : signature HMAC-SHA512 exigée, autres événements ignorés", async () => {
    const { deps, calls } = makeDeps({
      orderByReference: async () => ({
        id: "o",
        reference: "GSPX",
        user_id: "u1",
        plan_id: "premium",
        months: 1,
        amount_xof: 5000,
        provider: "paystack",
        status: "pending",
        created_at: "",
      }),
      fetch: async () => json(200, { status: true, data: { status: "success", amount: 500000, currency: "XOF" } }),
    });
    const body = JSON.stringify({ event: "charge.success", data: { reference: "GSPX" } });
    expect((await handleWebhook(deps, "paystack", body, new Headers({ "x-paystack-signature": "00" }))).status).toBe(401);
    const sig = await hmacHex("SHA-512", "sk", body);
    expect((await handleWebhook(deps, "paystack", body, new Headers({ "x-paystack-signature": sig }))).body.status).toBe("paid");
    expect(calls.apply[0][0]).toMatchObject({ amount: 5000, currency: "XOF" });
    const other = JSON.stringify({ event: "transfer.success", data: { reference: "GSPX" } });
    expect(
      (await handleWebhook(deps, "paystack", other, new Headers({ "x-paystack-signature": await hmacHex("SHA-512", "sk", other) }))).body.ignored,
    ).toBe(true);
  });

  it("vérification planifiée : erreurs du prestataire comptées sans arrêter le traitement", async () => {
    const { deps } = makeDeps({ fetch: async () => json(200, { code: "609", message: "AUTH_NOT_FOUND" }) });
    const r = await handleReconcile(deps);
    expect(r.body).toMatchObject({ checked: 0, errors: [expect.stringContaining("identifiants")] });
    const ok = makeDeps();
    expect((await handleReconcile(ok.deps)).body).toMatchObject({ checked: 1, paid: 1 });
  });

  it("test de connexion : clés absentes signalées, aucun « connecté » sans appel réussi", async () => {
    const { deps, calls } = makeDeps({ env: { PAYSTACK_SECRET_KEY: "" } });
    const r = await handleHealth(deps, "paystack");
    expect(r).toMatchObject({ status: 412, body: { state: "missing_config" } });
    expect(calls.health[0][2]).toBe(true);
    const ok = makeDeps({ fetch: async () => json(200, { status: true, data: [] }) });
    expect((await handleHealth(ok.deps, "paystack")).body.state).toBe("connected");
    expect((await handleHealth(ok.deps, "stripe")).status).toBe(400);
  });
});
