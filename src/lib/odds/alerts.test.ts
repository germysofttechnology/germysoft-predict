import { describe, expect, it } from "vitest";
import { isAlertMet, validateAlertThreshold } from "./alerts";

describe("isAlertMet", () => {
  it("« au moins » : déclenche à partir du seuil, seuil inclus", () => {
    expect(isAlertMet("at_least", 2, 2.4)).toBe(true);
    expect(isAlertMet("at_least", 2, 2)).toBe(true);
    expect(isAlertMet("at_least", 2, 1.95)).toBe(false);
  });
  it("« au plus » : déclenche à partir du seuil, seuil inclus", () => {
    expect(isAlertMet("at_most", 2.5, 2.3)).toBe(true);
    expect(isAlertMet("at_most", 2.5, 2.5)).toBe(true);
    expect(isAlertMet("at_most", 2.5, 2.6)).toBe(false);
  });
  it("cote invalide : jamais déclenchée", () => {
    expect(isAlertMet("at_least", 2, Number.NaN)).toBe(false);
    expect(isAlertMet("at_most", Number.NaN, 2)).toBe(false);
  });
});

describe("validateAlertThreshold", () => {
  it("accepte la virgule française et arrondit au centime", () => {
    expect(validateAlertThreshold("2,456")).toEqual({ ok: true, value: 2.46 });
    expect(validateAlertThreshold(" 1,85 ")).toEqual({ ok: true, value: 1.85 });
  });
  it("refuse une valeur vide ou non numérique", () => {
    expect(validateAlertThreshold("").ok).toBe(false);
    expect(validateAlertThreshold("abc").ok).toBe(false);
  });
  it("refuse hors bornes : ≤ 1 et > 1000", () => {
    expect(validateAlertThreshold("1").ok).toBe(false);
    expect(validateAlertThreshold("1000,01").ok).toBe(false);
    expect(validateAlertThreshold("1000").ok).toBe(true);
  });
});
