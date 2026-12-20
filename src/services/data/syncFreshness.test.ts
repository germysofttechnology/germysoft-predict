import { describe, expect, it } from "vitest";
import { describeFreshness } from "./syncFreshness";

const now = new Date("2026-12-20T09:30:00Z");

describe("describeFreshness", () => {
  it("signale un échec plus récent que le dernier succès", () => {
    const [fx] = describeFreshness(
      [{ job: "fixtures", last_success_at: null, last_failure_at: "2026-12-20T03:10:00Z" }],
      now,
    );
    expect(fx.failed).toBe(true);
    expect(fx.text).toBe("Calendrier : échec il y a 6 heures");
  });

  it("garde le succès lorsqu'il est plus récent que l'échec", () => {
    const [r] = describeFreshness(
      [{ job: "results", last_success_at: "2026-12-20T09:05:00Z", last_failure_at: "2026-12-19T22:00:00Z" }],
      now,
    );
    expect(r.failed).toBe(false);
    expect(r.text).toBe("Résultats : synchronisé il y a 25 minutes");
  });

  it("indique l'absence d'historique sans rien inventer", () => {
    const [o] = describeFreshness([{ job: "odds", last_success_at: null, last_failure_at: null }], now);
    expect(o.text).toBe("Cotes : aucune synchronisation enregistrée");
  });

  it("trie dans l'ordre calendrier, résultats, cotes, classements", () => {
    const rows = ["standings", "odds", "results", "fixtures"].map((job) => ({
      job,
      last_success_at: null,
      last_failure_at: null,
    }));
    expect(describeFreshness(rows, now).map((l) => l.job)).toEqual(["fixtures", "results", "odds", "standings"]);
  });
});
