import { describe, expect, it } from "vitest";
import { NOTE_MAX_LENGTH, validateNote } from "./note";

describe("validateNote", () => {
  it("découpe les espaces en bordure", () => {
    expect(validateNote("  Blessure à vérifier  ")).toEqual({ ok: true, value: "Blessure à vérifier" });
  });
  it("refuse une note vide ou faite d'espaces", () => {
    expect(validateNote("   ").ok).toBe(false);
  });
  it("accepte exactement 1000 caractères, refuse 1001", () => {
    expect(validateNote("x".repeat(NOTE_MAX_LENGTH)).ok).toBe(true);
    expect(validateNote("x".repeat(NOTE_MAX_LENGTH + 1)).ok).toBe(false);
  });
});
