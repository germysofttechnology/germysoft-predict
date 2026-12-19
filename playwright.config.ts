import { defineConfig, devices } from "@playwright/test";

/**
 * Tests de bout en bout (mode démonstration, sans appel réseau réel).
 * Le serveur de test sert le build d'aperçu. Pour un navigateur précis : CHROME_PATH=/chemin/vers/chrome.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:4173",
    viewport: { width: 1440, height: 900 },
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run build:preview && npx vite preview --outDir dist-preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
