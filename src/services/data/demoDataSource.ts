import { generateDemoDay, type DemoDay } from "@/services/demo/generator";
import type { DataSource } from "./DataSource";
import { AI_PROVIDERS_NOT_CONFIGURED, enforceHonestStatus } from "./providerStatus";

const cache = new Map<string, DemoDay>();

function dayData(day: Date): DemoDay {
  const key = day.toISOString().slice(0, 10);
  let d = cache.get(key);
  if (!d) {
    d = generateDemoDay(day);
    cache.set(key, d);
  }
  return d;
}

export const demoDataSource: DataSource = {
  kind: "demo",
  async getDashboard(day) {
    return dayData(day).dashboard;
  },
  async getMatchesOfDay(day) {
    return dayData(day).dashboard.insights;
  },
  async getProviderStatuses() {
    return enforceHonestStatus([
      ...AI_PROVIDERS_NOT_CONFIGURED,
      {
        id: "germysoft-stats",
        name: "Moteur statistique GermySoft",
        role: "Poisson · calcul local",
        state: "demo",
        model: "poisson-v0.1",
        lastCheckedAt: new Date().toISOString(),
        message: "Calcul exécuté dans le navigateur sur des données fictives.",
      },
    ]);
  },
  async getNotifications() {
    return dayData(new Date()).notifications;
  },
};
