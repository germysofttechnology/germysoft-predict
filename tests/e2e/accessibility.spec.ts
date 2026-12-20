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
      const summary = blocking.map((v) => `${v.impact} ${v.id} (${v.nodes.length}) : ${v.help}`);
      expect(summary, "violations bloquantes").toEqual([]);
    });
  }
});
