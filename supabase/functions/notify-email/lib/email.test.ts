import { describe, expect, it } from "vitest";
import { absoluteLink, dispatch, EmailError, parseEmailSettings, type PendingEmail, renderEmail, resendHealth, sendEmail } from "./email.ts";

const N: PendingEmail = {
  id: "n1",
  email: "awa@exemple.ci",
  display_name: "Awa",
  kind: "odds",
  title: "Value bet : ASEC <Mimosas> – Africa Sports",
  body: "Victoire domicile à 2,10 (Pinnacle). Estimation, pas un gain garanti.",
  link: "/value-bets",
  created_at: "2026-11-27T10:00:00Z",
};
const S = { from: "GermySoft-Predict <alertes@germysoft.ci>", appUrl: "https://predict.germysoft.ci" };

const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("notify-email", () => {
  it("réglages : adresse https et expéditeur nettoyés", () => {
    expect(parseEmailSettings({ from: "  a@b.ci ", appUrl: "https://x.ci/" })).toEqual({ from: "a@b.ci", appUrl: "https://x.ci" });
    expect(parseEmailSettings({ from: "", appUrl: "http://x.ci" })).toEqual({ from: null, appUrl: null });
    expect(parseEmailSettings(null)).toEqual({ from: null, appUrl: null });
  });

  it("liens absolus uniquement pour les chemins internes", () => {
    expect(absoluteLink("/value-bets", S.appUrl)).toBe("https://predict.germysoft.ci/#/value-bets");
    expect(absoluteLink("https://ailleurs.com", S.appUrl)).toBeNull();
    expect(absoluteLink("//ailleurs.com", S.appUrl)).toBeNull();
    expect(absoluteLink("/value-bets", null)).toBeNull();
  });

  it("e-mail : texte échappé, lien, mention responsable", () => {
    const m = renderEmail(N, S);
    expect(m.subject).toBe(N.title);
    expect(m.html).toContain("ASEC &lt;Mimosas&gt;");
    expect(m.html).not.toContain("<Mimosas>");
    expect(m.html).toContain("https://predict.germysoft.ci/#/value-bets");
    expect(m.text).toContain("Bonjour Awa,");
    expect(m.text).toMatch(/jamais des certitudes/);
    expect(renderEmail({ ...N, link: null, display_name: null }, { from: S.from, appUrl: null }).html).not.toContain("<a ");
  });

  it("test de connexion : domaine de l'expéditeur vérifié requis", async () => {
    const ok = async () => res(200, { data: [{ name: "germysoft.ci", status: "verified" }] });
    await expect(resendHealth("k", S.from, ok)).resolves.toContain("vérifié");
    await expect(resendHealth("k", null, ok)).resolves.toContain("Renseignez l'expéditeur");
    const pending = async () => res(200, { data: [{ name: "germysoft.ci", status: "pending" }] });
    await expect(resendHealth("k", S.from, pending)).rejects.toMatchObject({ kind: "missing_config" });
    await expect(resendHealth("k", "x@autre.ci", ok)).rejects.toThrow(/autre\.ci/);
    await expect(resendHealth("k", S.from, async () => res(401, { message: "API key is invalid" }))).rejects.toMatchObject({ kind: "auth" });
  });

  it("envoi : requête Resend et classement des erreurs", async () => {
    let sent: { url: string; init?: RequestInit } | null = null;
    const id = await sendEmail("k", S.from, N.email!, renderEmail(N, S), async (url, init) => ((sent = { url, init }), res(200, { id: "re_1" })));
    expect(id).toBe("re_1");
    expect(sent!.url).toBe("https://api.resend.com/emails");
    const payload = JSON.parse(String(sent!.init!.body));
    expect(payload).toMatchObject({ from: S.from, to: [N.email] });
    expect((sent!.init!.headers as Record<string, string>).Authorization).toBe("Bearer k");
    await expect(sendEmail("k", S.from, "x", renderEmail(N, S), async () => res(429, {}))).rejects.toMatchObject({ kind: "rate_limit" });
    await expect(sendEmail("k", S.from, "x", renderEmail(N, S), async () => res(422, { message: "Invalid `to`" }))).rejects.toMatchObject({
      kind: "rejected",
    });
  });

  it("lot : succès, adresse absente, refus individuel puis arrêt sur limite de débit", async () => {
    const batch: PendingEmail[] = [N, { ...N, id: "n2", email: null }, { ...N, id: "n3", email: "bad" }, { ...N, id: "n4" }, { ...N, id: "n5" }];
    const marks: [string, boolean, string | undefined][] = [];
    const released: string[] = [];
    let calls = 0;
    const r = await dispatch({
      claim: async () => batch,
      mark: async (id, ok, error) => void marks.push([id, ok, error]),
      release: async (id) => void released.push(id),
      send: async (n) => {
        calls++;
        if (n.email === "bad") throw new EmailError("Resend : envoi refusé.", "rejected");
        if (n.id === "n4") throw new EmailError("Resend : limite d'envoi atteinte.", "rate_limit");
      },
    });
    expect(r).toEqual({ sent: 1, failed: 2, deferred: 2, stop: "Resend : limite d'envoi atteinte." });
    expect(marks).toEqual([
      ["n1", true, undefined],
      ["n2", false, "Adresse e-mail inconnue."],
      ["n3", false, "Resend : envoi refusé."],
    ]);
    expect(released).toEqual(["n4", "n5"]);
    expect(calls).toBe(3);
  });
});
