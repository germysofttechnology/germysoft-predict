const LOCALE = "fr-FR";

/** Espace fine insécable avant « % » (typographie française, jamais de retour à la ligne). */
export const formatPercent = (p: number, digits = 0) =>
  `${(p * 100).toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits })}\u202F%`;

export const formatDecimal = (v: number, digits = 1) => v.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const formatOdds = (o: number) => o.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatSigned = (v: number, digits = 1, suffix = "") => {
  const s = v.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${v > 0 ? "+" : ""}${s}${suffix}`;
};

export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });

export const formatDateLong = (d: Date) => d.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString(LOCALE, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** « il y a 5 min », « il y a 2 h »… */
export function formatRelative(iso: string, now: Date = new Date()): string {
  const diff = Math.round((now.getTime() - new Date(iso).getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(-diff, "second");
  if (abs < 3600) return rtf.format(-Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(-Math.round(diff / 3600), "hour");
  return rtf.format(-Math.round(diff / 86400), "day");
}

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const formatDateShort = (iso: string) => new Date(iso).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" });
