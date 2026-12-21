import { describe, expect, it } from "vitest";
import { buildIcs, escapeText, foldLine, icsDate } from "./ics";

const NOW = new Date("2026-12-21T10:00:00Z");

describe("ics", () => {
  it("date au format UTC compact", () => {
    expect(icsDate(new Date("2026-12-25T18:05:09Z"))).toBe("20261225T180509Z");
  });
  it("échappe virgules, points-virgules, antislashs et retours à la ligne", () => {
    expect(escapeText("Abidjan, Côte; a\\b\nfin")).toBe("Abidjan\\, Côte\\; a\\\\b\\nfin");
  });
  it("replie les lignes longues sans couper un caractère", () => {
    const long = "é".repeat(60);
    const folded = foldLine(long);
    for (const part of folded.split("\r\n")) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, "")).toBe(long);
  });
  it("calendrier vide : valide, sans événement", () => {
    const out = buildIcs([], NOW);
    expect(out).toContain("BEGIN:VCALENDAR");
    expect(out).not.toContain("BEGIN:VEVENT");
    expect(out.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
  it("événement : début, fin par défaut de 2 heures, titre échappé", () => {
    const out = buildIcs([{ uid: "m1", start: "2026-12-25T18:00:00Z", summary: "Équipe A, Équipe B" }], NOW);
    expect(out).toContain("DTSTART:20261225T180000Z");
    expect(out).toContain("DTEND:20261225T200000Z");
    expect(out).toContain("SUMMARY:Équipe A\\, Équipe B");
  });
  it("un même identifiant n'est écrit qu'une fois, une date invalide est ignorée", () => {
    const out = buildIcs(
      [
        { uid: "m1", start: "2026-12-25T18:00:00Z", summary: "A" },
        { uid: "m1", start: "2026-12-25T18:00:00Z", summary: "A" },
        { uid: "m2", start: "pas une date", summary: "B" },
      ],
      NOW,
    );
    expect(out.match(/BEGIN:VEVENT/g)?.length).toBe(1);
  });
});
