import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** Pages de l'espace connecté testées pour l'accessibilité (WCAG 2.0/2.1 niveaux A et AA). */
const ROUTES = [
  "/",
  "/matchs-du-jour",
  "/matchs",
  "/predictions",
  "/consensus",
  "/analyse",
  "/combinaisons",
  "/journal", "/alertes-cotes", "/rapport-hebdomadaire",
  "/value-bets",
  "/simulateur",
  "/live",
  "/historique",
  "/performance",
  "/favoris",
  "/notifications",
  "/abonnements",
  "/profil",
  "/parametres",
];

async function enterDemo(page: Page) {
  await page.goto("/#/connexion");
  await page.getByText("Démo analyste", { exact: false }).first().click();
  await expect(page.getByText("Mode démonstration").first()).toBeVisible();
}

test.describe("accessibilité : démonstration analyste", () => {
  test.beforeEach(async ({ page }) => {
    await enterDemo(page);
  });

  for (const route of ROUTES) {
    test(`${route} : aucune violation critique ou grave`, async ({ page }) => {
      await page.goto(`/#${route}`);
      await expect(page.locator("main")).not.toHaveText(/Chargement/, { timeout: 30_000 });
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const blocking = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
      const summary = blocking.map(
        (v) =>
          `${v.impact} ${v.id} (${v.nodes.length}) : ${v.help} [${v.nodes
            .map((n) => n.target.join(" "))
            .slice(0, 3)
            .join(" | ")}]`,
      );
      expect(summary, "violations bloquantes").toEqual([]);
    });
  }
});

/** Pages publiques (sans connexion). */
const PUBLIC_ROUTES = ["/connexion", "/inscription", "/reinitialisation", "/mentions-legales", "/conditions", "/confidentialite", "/jeu-responsable"];

test.describe("accessibilité : pages publiques", () => {
  for (const route of PUBLIC_ROUTES) {
    test(`${route} : aucune violation critique ou grave`, async ({ page }) => {
      await page.goto(`/#${route}`);
      await expect(page.locator("main, form, h1").first()).toBeVisible({ timeout: 30_000 });
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const blocking = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
      expect(
        blocking.map((v) => `${v.impact} ${v.id} (${v.nodes.length}) : ${v.help}`),
        "violations bloquantes",
      ).toEqual([]);
    });
  }
});

test.describe("accessibilité : administration (démonstration administrateur)", () => {
  test("/admin : aucune violation critique ou grave", async ({ page }) => {
    await page.goto("/#/connexion");
    await page.getByText("Démo administrateur", { exact: false }).first().click();
    await expect(page.getByText("Mode démonstration").first()).toBeVisible();
    await page.goto("/#/admin");
    await expect(page.getByRole("heading", { name: "Administration" })).toBeVisible({ timeout: 30_000 });
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const blocking = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(
      blocking.map((v) => `${v.impact} ${v.id} (${v.nodes.length}) : ${v.help}`),
      "violations bloquantes",
    ).toEqual([]);
  });
});
