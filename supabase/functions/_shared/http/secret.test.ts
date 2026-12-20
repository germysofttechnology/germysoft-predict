import { describe, expect, it } from "vitest";
import { timingSafeEqual } from "./secret.ts";

describe("timingSafeEqual", () => {
  it("accepte une chaîne identique", () => {
    expect(timingSafeEqual("cle-secrete-42", "cle-secrete-42")).toBe(true);
  });

  it("refuse une chaîne différente de même longueur", () => {
    expect(timingSafeEqual("cle-secrete-42", "cle-secrete-43")).toBe(false);
  });

  it("refuse une chaîne plus courte ou plus longue, y compris un préfixe", () => {
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
    expect(timingSafeEqual("abcd", "abc")).toBe(false);
    expect(timingSafeEqual("abc", "")).toBe(false);
  });

  it("accepte deux chaînes vides", () => {
    expect(timingSafeEqual("", "")).toBe(true);
  });
});
