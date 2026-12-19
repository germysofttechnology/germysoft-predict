/**
 * Rapprochement des événements d'un fournisseur de cotes avec nos matchs :
 * noms d'équipes normalisés (similarité de jetons) + horaire proche.
 * Un événement sans correspondance fiable est ignoré et signalé, jamais forcé.
 */

const STOPWORDS = new Set([
  "fc",
  "cf",
  "afc",
  "sc",
  "ac",
  "as",
  "ssc",
  "us",
  "cd",
  "ud",
  "rc",
  "rcd",
  "sd",
  "club",
  "de",
  "the",
  "calcio",
  "1",
  "sv",
  "vfb",
  "vfl",
  "tsg",
  "bsc",
  "fk",
  "sk",
  "real",
  "olympique",
  "stade",
  "association",
  "sporting",
]);

// Variantes de noms de villes et de clubs (anglais / allemand) ramenées à une forme commune.
// Clés et valeurs sont déjà sans accents ni majuscules.
const TOKEN_ALIASES: Record<string, string> = {
  munich: "munchen",
  cologne: "koln",
};

export function normalizeTeamName(name: string): string[] {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => TOKEN_ALIASES[t] ?? t);
  const meaningful = base.filter((t) => !STOPWORDS.has(t));
  return meaningful.length ? meaningful : base;
}

export function teamSimilarity(a: string, b: string): number {
  const ta = new Set(normalizeTeamName(a));
  const tb = new Set(normalizeTeamName(b));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const jaccard = inter / (ta.size + tb.size - inter);
  // Un nom entièrement contenu dans l'autre (« Wolverhampton » / « Wolverhampton Wanderers »)
  const contained = inter === Math.min(ta.size, tb.size) ? 0.75 : 0;
  return Math.max(jaccard, contained);
}

export interface CandidateMatch {
  id: string;
  kickoff_at: string;
  home_name: string;
  away_name: string;
}

export function findMatch(
  event: { home_team: string; away_team: string; commence_time: string },
  candidates: CandidateMatch[],
  opts: { maxHoursApart?: number; minScore?: number } = {},
): { match: CandidateMatch; score: number } | null {
  const maxMs = (opts.maxHoursApart ?? 3) * 3_600_000;
  const minScore = opts.minScore ?? 0.6;
  let best: { match: CandidateMatch; score: number } | null = null;
  for (const c of candidates) {
    if (Math.abs(new Date(c.kickoff_at).getTime() - new Date(event.commence_time).getTime()) > maxMs) continue;
    const h = teamSimilarity(event.home_team, c.home_name);
    const a = teamSimilarity(event.away_team, c.away_name);
    if (h < 0.5 || a < 0.5) continue;
    const score = (h + a) / 2;
    if (score >= minScore && (!best || score > best.score)) best = { match: c, score };
  }
  return best;
}
