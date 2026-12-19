import { expect, test, type Page } from "@playwright/test";

/** Routes de l'espace connecté, accessibles à l'analyste de démonstration. */
const ANALYST_ROUTES = [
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

/** Libellés qui ne doivent jamais apparaître pour un utilisateur (chantiers internes, configuration manquante). */
const FORBIDDEN = [/\(phase \d+\)/i, /Prévu en phase/i, /Configuration requise/i];

async function enterDemo(page: Page, button: string) {
  await page.goto("/#/connexion");
  await page.getByText(button, { exact: false }).first().click();
  await expect(page.getByText("Mode démonstration").first()).toBeVisible();
}

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`page: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  return errors;
}

test.describe("démonstration : analyste", () => {
  test.beforeEach(async ({ page }) => {
    await enterDemo(page, "Démo analyste");
  });

  for (const route of ANALYST_ROUTES) {
    test(`${route} s'affiche sans erreur ni libellé de développement`, async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(`/#${route}`);
      const main = page.locator("main");
      await expect(main).not.toHaveText(/Chargement/, { timeout: 30_000 });
      const text = (await main.innerText()).trim();
      expect(text.length, "la page doit avoir du contenu").toBeGreaterThan(100);
      for (const pattern of FORBIDDEN) expect(text, `libellé interdit : ${pattern}`).not.toMatch(pattern);
      expect(errors, "aucune erreur JavaScript ni console").toEqual([]);
    });
  }

  test("l'administration est refusée à l'analyste", async ({ page }) => {
    await page.goto("/#/admin");
    await expect(page.getByText(/administrateur|réservé|accès/i).first()).toBeVisible();
  });
});

test.describe("démonstration : administrateur", () => {
  test("l'administration s'ouvre et affiche ses onglets", async ({ page }) => {
    await enterDemo(page, "Démo administrateur");
    await page.goto("/#/admin");
    await expect(page.getByRole("heading", { name: "Administration" })).toBeVisible();
  });
});
