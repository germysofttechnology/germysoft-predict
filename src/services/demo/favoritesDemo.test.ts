import { describe, expect, it } from "vitest";
import { DEMO_COMPETITIONS, removeDemoFavorite, toggleDemoCompetition } from "./favoritesDemo";
import { demoAccount, demoPlans } from "./accountDemo";

describe("favoris de démonstration", () => {
  it("ajoute puis retire une compétition", () => {
    const id = DEMO_COMPETITIONS.at(-1)!.id;
    const removeIfPresent = () => {
      if (toggleDemoCompetition(id) === "added") toggleDemoCompetition(id);
    };
    removeIfPresent();
    expect(toggleDemoCompetition(id)).toBe("added");
    expect(toggleDemoCompetition(id)).toBe("removed");
  });

  it("ignore un identifiant inconnu", () => {
    expect(toggleDemoCompetition("inconnu")).toBe("removed");
  });

  it("retire un favori par son identifiant", () => {
    const id = DEMO_COMPETITIONS.at(-1)!.id;
    toggleDemoCompetition(id);
    removeDemoFavorite(`demo-${id}`);
    expect(toggleDemoCompetition(id)).toBe("added");
    toggleDemoCompetition(id);
  });
});

describe("compte de démonstration", () => {
  it("donne une offre Premium pour l'analyste et Expert pour l'admin", () => {
    expect(demoAccount("premium").plan.id).toBe("premium");
    expect(demoAccount("admin").plan.id).toBe("expert");
    expect(demoAccount("admin").staff_roles).toEqual(["admin"]);
  });

  it("propose un catalogue d'offres cohérent", () => {
    const plans = demoPlans();
    expect(plans.map((p) => p.id)).toEqual(["free", "starter", "premium", "expert"]);
    expect(plans.map((p) => p.rank)).toEqual([1, 2, 3, 4]);
  });
});
