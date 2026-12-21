/**
 * Génération d'un fichier iCalendar (RFC 5545) pour les rencontres suivies.
 * Pure : aucune dépendance au navigateur, testée.
 */
export interface CalendarEvent {
  /** Identifiant stable : deux événements de même identifiant ne sont écrits qu'une fois. */
  uid: string;
  /** Coup d'envoi en ISO 8601. */
  start: string;
  /** Durée estimée en minutes (défaut : 120). */
  durationMinutes?: number;
  summary: string;
  description?: string;
}

const CRLF = "\r\n";
const MAX_OCTETS = 75;
const enc = new TextEncoder();

/** Échappe une valeur de texte selon la RFC 5545. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Format UTC compact : 20261225T180000Z. */
export function icsDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

/** Replie une ligne de plus de 75 octets (sans couper un caractère UTF-8). */
export function foldLine(line: string): string {
  if (enc.encode(line).length <= MAX_OCTETS) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  let limit = MAX_OCTETS;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) {
      parts.push(current);
      current = "";
      size = 0;
      limit = MAX_OCTETS - 1; // les lignes suivantes commencent par un espace
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

export function buildIcs(events: readonly CalendarEvent[], now: Date): string {
  const seen = new Set<string>();
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//GermySoft-Technology//GermySoft-Predict//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  const stamp = icsDate(now);
  for (const ev of events) {
    if (seen.has(ev.uid)) continue;
    const start = new Date(ev.start);
    if (!Number.isFinite(start.getTime())) continue;
    seen.add(ev.uid);
    const end = new Date(start.getTime() + (ev.durationMinutes ?? 120) * 60_000);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeText(ev.uid)}@germysoft-predict`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(start)}`,
      `DTEND:${icsDate(end)}`,
      `SUMMARY:${escapeText(ev.summary)}`,
    );
    if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join(CRLF) + CRLF;
}
