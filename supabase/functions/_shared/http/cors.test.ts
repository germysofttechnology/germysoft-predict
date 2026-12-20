import { describe, expect, it } from "vitest";
import { DEV_ORIGINS, parseAllowedOrigins, withCors } from "./cors.ts";

const ok = () =>
  new Response("{}", { status: 200, headers: { "Content-Type": "application/json", "Access-Control-Allow-Methods": "POST, OPTIONS" } });
const req = (origin: string | null, method = "POST") => new Request("https://x.test/fn", { method, headers: origin ? { origin } : {} });

describe("parseAllowedOrigins", () => {
  it("garde toujours les origines de développement", () => {
    expect(parseAllowedOrigins(undefined)).toEqual([...DEV_ORIGINS]);
    expect(DEV_ORIGINS).toContain("http://localhost:8080");
  });
  it("ajoute les origines configurées sans barre finale et sans doublon", () => {
    const list = parseAllowedOrigins(" https://app.germysoft.ci/ , http://localhost:8080 ,");
    expect(list).toContain("https://app.germysoft.ci");
    expect(list.filter((o) => o === "http://localhost:8080")).toHaveLength(1);
  });
  it("ignore les valeurs qui ne sont pas des origines", () => {
    expect(parseAllowedOrigins("*, javascript:alert(1), https://a.ci/chemin")).not.toEqual(expect.arrayContaining(["*"]));
    expect(parseAllowedOrigins("*, javascript:alert(1)")).toEqual([...DEV_ORIGINS]);
  });
});

describe("withCors", () => {
  const allowed = ["https://app.germysoft.ci", "http://localhost:8080"];
  const handler = withCors(ok, allowed);

  it("accorde l'origine autorisée, et seulement elle", async () => {
    const res = await handler(req("https://app.germysoft.ci"));
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.germysoft.ci");
    expect(res.headers.get("Vary")).toBe("Origin");
  });
  it("n'envoie aucun ACAO pour une origine inconnue", async () => {
    const res = await handler(req("https://evil.test"));
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(res.status).toBe(200);
  });
  it("n'envoie aucun ACAO sans en-tête Origin (appels serveur)", async () => {
    expect((await handler(req(null))).headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
  it("ne renvoie jamais le joker *", async () => {
    expect((await withCors(ok, ["*"])(req("https://evil.test"))).headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
  it("répond à la requête préalable sans appeler le gestionnaire", async () => {
    let called = false;
    const pre = withCors(() => {
      called = true;
      return ok();
    }, allowed);
    const res = await pre(req("https://app.germysoft.ci", "OPTIONS"));
    expect(called).toBe(false);
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.germysoft.ci");
  });
  it("conserve le corps et les en-têtes existants", async () => {
    const res = await handler(req("https://app.germysoft.ci"));
    expect(await res.text()).toBe("{}");
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("POST, OPTIONS");
  });
});
