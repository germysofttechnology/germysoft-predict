import { expect, test, type Page } from "@playwright/test";

/** Pages de l'espace connecté vérifiées en largeur mobile : aucun débordement horizontal de la page. */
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

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test.describe("réactivité : largeur mobile 390 px", () => {
  test.beforeEach(async ({ page }) => {
    await enterDemo(page);
  });

  for (const route of ROUTES) {
    test(`${route} : pas de débordement horizontal`, async ({ page }) => {
      await page.goto(`/#${route}`);
      await expect(page.locator("main")).not.toHaveText(/Chargement/, { timeout: 30_000 });
      const overflow = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        offenders: [...document.querySelectorAll("main *")]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > window.innerWidth + 1 && !el.closest("[data-scroll-x]") && !el.closest(".overflow-x-auto");
          })
          .slice(0, 5)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`),
      }));
      expect(overflow.page, `débordement ${overflow.page}px ; éléments : ${overflow.offenders.join(" | ")}`).toBeLessThanOrEqual(1);
    });
  }
});
