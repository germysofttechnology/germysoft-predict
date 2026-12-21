import { describe, expect, it } from "vitest";
import { normalizeSearch, searchPages } from "./pages";

const PAGES = [
  { path: "/rapport-hebdomadaire", label: "Rapport hebdomadaire", description: "Bilan des 7 derniers jours" },
  { path: "/alertes-cotes", label: "Alertes de cotes", description: "Seuil de cote" },
  { path: "/historique", label: "Historique", description: "Résultats réglés" },
];

describe("searchPages", () => {
  it("ignore la casse et les accents", () => {
    expect(normalizeSearch("  RÉSULTATS ")).toBe("resultats");
    expect(searchPages(PAGES, "resultats").map((p) => p.path)).toEqual(["/historique"]);
  });
  it("cherche aussi dans la description", () => {
    expect(searchPages(PAGES, "seuil").map((p) => p.path)).toEqual(["/alertes-cotes"]);
  });
  it("terme vide : aucun résultat", () => {
    expect(searchPages(PAGES, "   ")).toEqual([]);
  });
  it("limite le nombre de résultats", () => {
    expect(searchPages(PAGES.concat(PAGES), "a", 2)).toHaveLength(2);
  });
});
