/**
 * Formats normalisés communs à tous les fournisseurs.
 * Ces structures sont transmises telles quelles aux fonctions SQL
 * ingest_fixtures / ingest_standings / ingest_odds.
 */

export type MatchStatus = "scheduled" | "live" | "finished" | "postponed" | "cancelled" | "abandoned";

export interface NormalizedTeam {
  external_id: string;
  name: string;
  short_name?: string | null;
  country?: string | null;
  logo_url?: string | null;
}

export interface NormalizedFixture {
  external_id: string;
  competition_code: string;
  season: string | null;
  round: string | null;
  kickoff_at: string; // ISO 8601 UTC
  status: MatchStatus;
  home: NormalizedTeam;
  away: NormalizedTeam;
  home_score: number | null;
  away_score: number | null;
  ht_home_score: number | null;
  ht_away_score: number | null;
  venue: string | null;
  /** Minute de jeu transmise par le fournisseur (matchs en cours uniquement) */
  elapsed?: number | null;
  /** Phase du match selon le fournisseur (1H, HT, 2H, ET, P…) */
  live_phase?: string | null;
  /** Fin du match (rencontres terminées) : temps réglementaire, prolongation ou tirs au but ; absent si la source ne le précise pas */
  decided_in?: "regular" | "extra_time" | "penalties" | null;
  /** Score à la fin du temps réglementaire (90 minutes + arrêts de jeu), si la source le fournit */
  regular_home_score?: number | null;
  regular_away_score?: number | null;
}

export interface NormalizedStanding {
  team: NormalizedTeam;
  position: number | null;
  played: number | null;
  won: number | null;
  drawn: number | null;
  lost: number | null;
  goals_for: number | null;
  goals_against: number | null;
  points: number | null;
  form: string | null;
  group_name: string;
}

export interface OddsQuote {
  market: string; // FT_1X2, OU_2.5…
  selection: string; // home | draw | away | over | under
  line: number | null;
  bookmaker: string;
  odds: number;
  observed_at: string;
}

export interface OddsEvent {
  external_id: string;
  commence_time: string;
  home_team: string;
  away_team: string;
  quotes: OddsQuote[];
}

/** Compétition interne avec son identifiant chez le fournisseur. */
export interface CompetitionRef {
  id: string;
  code: string;
  name: string;
  country: string | null;
  externalId: string;
}

export interface CompetitionCandidate {
  externalId: string;
  name: string;
  country: string | null;
  type?: string | null;
}

export interface HealthResult {
  ok: boolean;
  detail: string;
  /** Quota restant si le fournisseur l'indique */
  remaining?: number | null;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/** Client HTTP injecté : réel dans l'Edge Function, simulé dans les tests. */
export type HttpClient = (url: string, init?: { headers?: Record<string, string> }) => Promise<HttpResponse>;

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly kind: "auth" | "rate_limit" | "unavailable" | "invalid_response" | "not_supported",
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface SportsAdapter {
  id: "api-football" | "football-data" | "sportmonks";
  secretName: string;
  health(key: string): Promise<HealthResult>;
  fixtures(key: string, competitions: CompetitionRef[], from: string, to: string): Promise<NormalizedFixture[]>;
  standings(key: string, competition: CompetitionRef): Promise<{ season: string; rows: NormalizedStanding[] } | null>;
  /** Historique complet des dernières saisons (apprentissage du moteur statistique). */
  history(key: string, competition: CompetitionRef, seasons: number): Promise<HistoryResult>;
  searchCompetition(key: string, hint: SearchHint): Promise<CompetitionCandidate[]>;
  /** Matchs en cours en une seule requête (si le fournisseur le permet). */
  live?(key: string, competitions: CompetitionRef[]): Promise<NormalizedFixture[]>;
  /** État de matchs précis (fin d'un match disparu du flux en direct). */
  byIds?(key: string, competitions: CompetitionRef[], externalIds: string[]): Promise<NormalizedFixture[]>;
}

export interface HistoryResult {
  fixtures: NormalizedFixture[];
  /** Bilan par saison ; une saison refusée par l'offre du fournisseur est signalée, pas inventée. */
  seasons: { season: string; count: number; error?: string }[];
}

export interface SearchHint {
  name?: string;
  country?: string;
  code?: string;
}
