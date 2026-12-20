import { describe, expect, it } from "vitest";
import { bearerToken, DELETE_CONFIRMATION, validateDeleteRequest } from "./request.ts";

describe("validateDeleteRequest", () => {
  it("accepte la confirmation exacte", () => {
    expect(validateDeleteRequest({ action: "delete", confirm: DELETE_CONFIRMATION })).toEqual({ ok: true });
  });
  it("refuse une autre action", () => {
    expect(validateDeleteRequest({ action: "export", confirm: DELETE_CONFIRMATION }).ok).toBe(false);
  });
  it("refuse une confirmation absente ou approximative", () => {
    expect(validateDeleteRequest({ action: "delete" }).ok).toBe(false);
    expect(validateDeleteRequest({ action: "delete", confirm: "supprimer" }).ok).toBe(false);
    expect(validateDeleteRequest({ action: "delete", confirm: " SUPPRIMER " }).ok).toBe(false);
  });
  it("refuse un corps vide, nul ou non objet", () => {
    for (const body of [null, undefined, "delete", 42, []]) {
      expect(validateDeleteRequest(body).ok).toBe(false);
    }
  });
  it("renvoie un statut 400 avec un message en français", () => {
    const r = validateDeleteRequest({});
    expect(r).toMatchObject({ ok: false, status: 400 });
  });
});

describe("bearerToken", () => {
  it("extrait le jeton, quelle que soit la casse du préfixe", () => {
    expect(bearerToken("Bearer abc.def")).toBe("abc.def");
    expect(bearerToken("bearer xyz")).toBe("xyz");
  });
  it("renvoie null sans en-tête ou sans jeton", () => {
    expect(bearerToken(null)).toBeNull();
    expect(bearerToken("Bearer   ")).toBeNull();
    expect(bearerToken("")).toBeNull();
  });
});
