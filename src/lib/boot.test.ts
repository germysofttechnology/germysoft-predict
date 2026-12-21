import { describe, expect, it } from "vitest";
import { isSplashDone, SPLASH_MIN_MS } from "./boot";

describe("isSplashDone", () => {
  it("reste affiché tant que la session n'est pas vérifiée", () => {
    expect(isSplashDone(true, SPLASH_MIN_MS * 3)).toBe(false);
  });
  it("reste affiché tant que la durée minimale n'est pas écoulée", () => {
    expect(isSplashDone(false, SPLASH_MIN_MS - 1)).toBe(false);
  });
  it("se retire quand la session est prête et la durée minimale écoulée", () => {
    expect(isSplashDone(false, SPLASH_MIN_MS)).toBe(true);
  });
});
